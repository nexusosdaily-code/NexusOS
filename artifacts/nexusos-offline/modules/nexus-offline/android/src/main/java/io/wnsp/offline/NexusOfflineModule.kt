package io.wnsp.offline

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.UUID

@SuppressLint("MissingPermission")
class NexusOfflineModule : Module() {
  private val serviceId = UUID.fromString("fab81880-5320-4fa1-8026-9c8ffd3f0600")
  private val writeId = UUID.fromString("fab81881-5320-4fa1-8026-9c8ffd3f0600")
  private val indicationId = UUID.fromString("fab81882-5320-4fa1-8026-9c8ffd3f0600")
  private val cccId = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
  private val alias = "nexus-wls-offline-device-v1"
  private val main = Handler(Looper.getMainLooper())
  private val context get() = appContext.reactContext ?: error("Native application unavailable")
  private var scan: ScanCallback? = null
  private var scanner: BluetoothLeScanner? = null
  private var gatt: BluetoothGatt? = null
  private var write: BluetoothGattCharacteristic? = null
  private var send: Promise? = null
  private var deadline: Runnable? = null
  private var sendDeadline: Runnable? = null

  override fun definition() = ModuleDefinition {
    Name("NexusOffline")
    Events("onPacket", "onLink")
    AsyncFunction("publicKey") { create: Boolean -> publicKey(create) }
    AsyncFunction("sign") { message: String -> sign(message) }
    AsyncFunction("start") { promise: Promise -> main.post {
      try { startLink(); promise.resolve(null) }
      catch (_: SecurityException) { stopLink(); promise.reject("PERMISSION", "Allow Nearby devices in Android settings.", null) }
      catch (e: Exception) { stopLink(); promise.reject("BLUETOOTH", e.message ?: "Bluetooth unavailable.", null) }
    } }
    AsyncFunction("stop") { promise: Promise -> main.post { stopLink(); promise.resolve(null) } }
    AsyncFunction("send") { packet: String, promise: Promise -> main.post { writePacket(packet, promise) } }
    OnDestroy { main.post { stopLink() } }
  }

  private fun store(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  @Synchronized private fun publicKey(create: Boolean): String? {
    val keys = store()
    if (!keys.containsAlias(alias)) {
      if (!create) return null
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
        initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
          .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
          .setDigests(KeyProperties.DIGEST_SHA256)
          .build())
      }.generateKeyPair()
    }
    val public = store().getCertificate(alias).publicKey as ECPublicKey
    return "04" + public.w.affineX.toString(16).padStart(64, '0') + public.w.affineY.toString(16).padStart(64, '0')
  }
  private fun sign(message: String): String {
    val data = message.toByteArray(Charsets.UTF_8)
    require(data.size in 1..8192)
    val key = store().getKey(alias, null) as? java.security.PrivateKey ?: error("Device key missing; enrol again.")
    return Signature.getInstance("SHA256withECDSA").run { initSign(key); update(data); sign().hex() }
  }
  private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 255) }
  private fun emitStage(state: String, detail: String = "") = sendEvent("onLink", mapOf("state" to state, "detail" to detail))

  private fun startLink() {
    stopLink()
    require(Build.VERSION.SDK_INT >= 31) { "Android 12 or newer is required for this pilot." }
    require(context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) { "BLE is not supported on this device." }
    if (listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT).any {
        context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }) throw SecurityException()
    val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
    require(adapter != null && adapter.isEnabled) { "Turn on Bluetooth and try again." }
    val activeScanner = adapter.bluetoothLeScanner ?: error("Bluetooth scanning is unavailable.")
    scanner = activeScanner
    val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) { main.post {
        if (scan !== this) return@post
        stopScan()
        emitStage("linking")
        try { gatt = result.device.connectGatt(context, false, callbacks, BluetoothDevice.TRANSPORT_LE)
          ?: error("Could not open Bluetooth connection.") }
        catch (_: Exception) { fail("Could not connect. Restart nearby mode on both devices.") }
      } }
      override fun onScanFailed(errorCode: Int) { main.post { if (scan === this) fail("Bluetooth scan failed ($errorCode).") } }
    }
    scan = callback
    activeScanner.startScan(listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(serviceId)).build()),
      ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
    emitStage("searching")
    deadline = Runnable { fail("No usable iPad Bluetooth connection. Restart nearby mode on both devices.") }.also {
      main.postDelayed(it, 40_000)
    }
  }
  private fun stopScan() {
    val current = scan
    scan = null
    if (current != null) runCatching { scanner?.stopScan(current) }
    scanner = null
  }
  private fun stopLink() {
    stopScan()
    deadline?.let(main::removeCallbacks); deadline = null
    sendDeadline?.let(main::removeCallbacks); sendDeadline = null
    val old = gatt
    gatt = null; write = null
    runCatching { old?.disconnect() }
    runCatching { old?.close() }
    send?.reject("LINK_CLOSED", "Bluetooth link closed.", null); send = null
  }
  private fun fail(message: String) { stopLink(); emitStage("error", message) }

  private val callbacks = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(link: BluetoothGatt, status: Int, state: Int) { main.post {
      if (link !== gatt) return@post
      try {
        if (status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED) fail("Bluetooth disconnected.")
        else if (state == BluetoothProfile.STATE_CONNECTED && !link.discoverServices()) fail("Could not discover the pilot service.")
      } catch (_: SecurityException) { fail("Bluetooth permission was withdrawn.") }
    } }
    @Suppress("DEPRECATION")
    override fun onServicesDiscovered(link: BluetoothGatt, status: Int) { main.post {
      if (link !== gatt) return@post
      try {
        val service = link.getService(serviceId)
        val tx = service?.getCharacteristic(writeId)
        val rx = service?.getCharacteristic(indicationId)
        val ccc = rx?.getDescriptor(cccId)
        if (status != BluetoothGatt.GATT_SUCCESS || tx == null || rx == null || ccc == null ||
          tx.properties and BluetoothGattCharacteristic.PROPERTY_WRITE == 0 ||
          rx.properties and BluetoothGattCharacteristic.PROPERTY_INDICATE == 0 ||
          !link.setCharacteristicNotification(rx, true)) { fail("This device does not expose the pilot BLE service."); return@post }
        write = tx
        val queued = if (Build.VERSION.SDK_INT >= 33)
          link.writeDescriptor(ccc, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE) == BluetoothStatusCodes.SUCCESS
        else { ccc.value = BluetoothGattDescriptor.ENABLE_INDICATION_VALUE; link.writeDescriptor(ccc) }
        if (!queued) fail("Could not subscribe to Bluetooth indications.")
      } catch (_: SecurityException) { fail("Bluetooth permission was withdrawn.") }
    } }
    override fun onDescriptorWrite(link: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) { main.post {
      if (link !== gatt || descriptor.uuid != cccId) return@post
      if (status != BluetoothGatt.GATT_SUCCESS) fail("Could not subscribe to Bluetooth indications.")
      else { deadline?.let(main::removeCallbacks); deadline = null; emitStage("ready") }
    } }
    override fun onCharacteristicWrite(link: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) { main.post {
      if (link !== gatt || characteristic.uuid != writeId) return@post
      sendDeadline?.let(main::removeCallbacks); sendDeadline = null
      val pending = send; send = null
      if (status == BluetoothGatt.GATT_SUCCESS) pending?.resolve(null)
      else { pending?.reject("ATT_WRITE", "iPad did not accept a Bluetooth packet.", null); fail("Bluetooth write failed.") }
    } }
    override fun onCharacteristicChanged(link: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
      delivered(link, characteristic.uuid, value.copyOf())
    }
    @Suppress("DEPRECATION")
    override fun onCharacteristicChanged(link: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      if (Build.VERSION.SDK_INT < 33) characteristic.value?.let { delivered(link, characteristic.uuid, it.copyOf()) }
    }
  }
  private fun delivered(link: BluetoothGatt, id: UUID, value: ByteArray) { main.post {
    if (link !== gatt || id != indicationId) return@post
    if (value.size !in 1..20) fail("Invalid Bluetooth packet size.")
    else sendEvent("onPacket", mapOf("hex" to value.hex()))
  } }
  @Suppress("DEPRECATION")
  private fun writePacket(packet: String, promise: Promise) {
    val link = gatt; val target = write
    if (link == null || target == null || send != null || !packet.matches(Regex("(?:[0-9a-f]{2}){1,20}"))) {
      promise.reject("ATT_WRITE", "Bluetooth packet could not be queued.", null); return
    }
    val data = packet.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    send = promise
    val queued = try {
      if (Build.VERSION.SDK_INT >= 33)
        link.writeCharacteristic(target, data, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
      else { target.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT; target.value = data; link.writeCharacteristic(target) }
    } catch (_: SecurityException) { false }
    if (!queued) { fail("Android could not write to the iPad."); return }
    sendDeadline = Runnable { fail("Timed out waiting for iPad Bluetooth acknowledgement.") }.also { main.postDelayed(it, 8_000) }
  }
}
