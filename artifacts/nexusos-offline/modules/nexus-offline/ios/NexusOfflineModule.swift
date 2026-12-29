import CoreBluetooth
import CryptoKit
import ExpoModulesCore
import Security
import UIKit

private enum PilotError: Error {
  case badKey, secureEnclaveUnavailable, keychain(OSStatus), invalidInput
}

public final class NexusOfflineModule: Module {
  private lazy var radio = PilotPeripheral { [weak self] name, body in self?.sendEvent(name, body) }
  private let keyQueue = DispatchQueue(label: "io.wnsp.offline.signing")
  private let keyName = "io.wnsp.offline.p256.v1"

  public func definition() -> ModuleDefinition {
    Name("NexusOffline")
    Events("onPacket", "onLink")
    AsyncFunction("publicKey") { (create: Bool) -> String? in
      try self.keyQueue.sync { try self.key(create)?.publicKey.x963Representation.hex }
    }
    AsyncFunction("sign") { (message: String) -> String in
      try self.keyQueue.sync {
        let data = Data(message.utf8)
        guard (1...8192).contains(data.count) else { throw PilotError.invalidInput }
        guard let key = try self.key(false) else { throw PilotError.badKey }
        return try key.signature(for: data).derRepresentation.hex
      }
    }
    AsyncFunction("start") { (promise: Promise) in
      guard UIDevice.current.userInterfaceIdiom == .pad else {
        promise.reject("IPAD_REQUIRED", "The Bluetooth peripheral in this pilot requires an iPad.")
        return
      }
      self.radio.start()
      promise.resolve(nil)
    }.runOnQueue(.main)
    AsyncFunction("stop") { self.radio.stop() }.runOnQueue(.main)
    AsyncFunction("send") { (packet: String, promise: Promise) in
      self.radio.write(packet, promise)
    }.runOnQueue(.main)
    OnDestroy { DispatchQueue.main.async { self.radio.stop() } }
  }

  private func key(_ create: Bool) throws -> SecureEnclave.P256.Signing.PrivateKey? {
    guard SecureEnclave.isAvailable else { throw PilotError.secureEnclaveUnavailable }
    let selector: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keyName, kSecAttrAccount as String: "device",
    ]
    var item: CFTypeRef?
    let result = SecItemCopyMatching(selector.merging([kSecReturnData as String: true]) { a, _ in a } as CFDictionary, &item)
    if result == errSecSuccess {
      guard let data = item as? Data else { throw PilotError.badKey }
      return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: data)
    }
    guard result == errSecItemNotFound else { throw PilotError.keychain(result) }
    guard create else { return nil }
    var attributes = selector
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, nil)
    guard let access else { throw PilotError.badKey }
    let generated = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    attributes[kSecValueData as String] = generated.dataRepresentation
    let added = SecItemAdd(attributes as CFDictionary, nil)
    guard added == errSecSuccess else { throw PilotError.keychain(added) }
    return generated
  }
}

private extension Data {
  var hex: String { map { String(format: "%02x", $0) }.joined() }
}

private final class PilotPeripheral: NSObject, CBPeripheralManagerDelegate {
  private let serviceId = CBUUID(string: "fab81880-5320-4fa1-8026-9c8ffd3f0600")
  private let writeId = CBUUID(string: "fab81881-5320-4fa1-8026-9c8ffd3f0600")
  private let indicationId = CBUUID(string: "fab81882-5320-4fa1-8026-9c8ffd3f0600")
  private let emit: (String, [String: String]) -> Void
  private var manager: CBPeripheralManager?
  private var target: CBMutableCharacteristic?
  private var central: CBCentral?
  private var pending: (Data, Promise)?
  private var startTimeout: DispatchWorkItem?
  private var writeTimeout: DispatchWorkItem?

  init(_ emit: @escaping (String, [String: String]) -> Void) { self.emit = emit }
  func start() {
    stop()
    manager = CBPeripheralManager(delegate: self, queue: .main)
    let timeout = DispatchWorkItem { [weak self] in self?.fail("No Galaxy connected. Restart nearby mode on both devices.") }
    startTimeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 120, execute: timeout)
  }
  func stop() {
    startTimeout?.cancel(); startTimeout = nil
    writeTimeout?.cancel(); writeTimeout = nil
    pending?.1.reject("LINK_CLOSED", "Bluetooth link closed.")
    pending = nil; central = nil; target = nil
    if let old = manager, old.state == .poweredOn { old.stopAdvertising(); old.removeAllServices() }
    manager?.delegate = nil; manager = nil
  }
  private func fail(_ detail: String) { stop(); emit("onLink", ["state": "error", "detail": detail]) }

  func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    guard peripheral === manager else { return }
    switch peripheral.state {
    case .poweredOn:
      guard target == nil else { return }
      let receiver = CBMutableCharacteristic(type: writeId, properties: [.write], value: nil, permissions: [.writeable])
      let sender = CBMutableCharacteristic(type: indicationId, properties: [.indicate], value: nil, permissions: [.readable])
      let service = CBMutableService(type: serviceId, primary: true)
      service.characteristics = [receiver, sender]
      target = sender; peripheral.add(service)
    case .unauthorized: fail("Allow Bluetooth in iPad Settings.")
    case .unsupported: fail("Bluetooth LE peripheral mode is unavailable.")
    case .poweredOff: fail("Turn on Bluetooth and try again.")
    case .resetting: fail("Bluetooth reset; start nearby mode again.")
    case .unknown: break
    @unknown default: fail("Bluetooth is unavailable.")
    }
  }
  func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
    guard peripheral === manager else { return }
    guard error == nil, service.uuid == serviceId else { fail("Could not open the iPad pilot service."); return }
    peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [serviceId]])
  }
  func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
    guard peripheral === manager else { return }
    if error != nil { fail("Could not advertise the iPad pilot service.") }
    else { emit("onLink", ["state": "advertising", "detail": ""]) }
  }
  func peripheralManager(_ peripheral: CBPeripheralManager, central subscriber: CBCentral, didSubscribeTo characteristic: CBCharacteristic) {
    guard peripheral === manager, characteristic.uuid == indicationId else { return }
    guard central == nil else { return }
    guard subscriber.maximumUpdateValueLength >= 20 else { fail("Bluetooth packet size is unsupported."); return }
    central = subscriber
    startTimeout?.cancel(); startTimeout = nil
    peripheral.stopAdvertising()
    emit("onLink", ["state": "ready", "detail": ""])
  }
  func peripheralManager(_ peripheral: CBPeripheralManager, central subscriber: CBCentral, didUnsubscribeFrom characteristic: CBCharacteristic) {
    if peripheral === manager, characteristic.uuid == indicationId, subscriber.identifier == central?.identifier {
      fail("Bluetooth disconnected.")
    }
  }
  func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
    guard peripheral === manager, let first = requests.first else { return }
    guard requests.count == 1, first.central.identifier == central?.identifier, first.characteristic.uuid == writeId,
      first.offset == 0, let value = first.value, (1...20).contains(value.count) else {
      peripheral.respond(to: first, withResult: .requestNotSupported); return
    }
    peripheral.respond(to: first, withResult: .success)
    emit("onPacket", ["hex": value.hex])
  }
  func write(_ packet: String, _ promise: Promise) {
    let raw = Array(packet.utf8)
    guard pending == nil, let manager, let target, let central,
      !raw.isEmpty, raw.count <= 40, raw.count % 2 == 0 else {
      promise.reject("ATT_WRITE", "Bluetooth packet could not be queued."); return
    }
    var bytes = Data()
    for i in stride(from: 0, to: raw.count, by: 2) {
      guard let value = UInt8(String(decoding: raw[i...i + 1], as: UTF8.self), radix: 16) else {
        promise.reject("ATT_WRITE", "Invalid Bluetooth packet."); return
      }
      bytes.append(value)
    }
    if manager.updateValue(bytes, for: target, onSubscribedCentrals: [central]) { promise.resolve(nil); return }
    pending = (bytes, promise)
    let timeout = DispatchWorkItem { [weak self] in self?.fail("Timed out waiting for Bluetooth backpressure.") }
    writeTimeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: timeout)
  }
  func peripheralManagerIsReady(toUpdateSubscribers peripheral: CBPeripheralManager) {
    guard peripheral === manager, let (bytes, promise) = pending, let target, let central,
      peripheral.updateValue(bytes, for: target, onSubscribedCentrals: [central]) else { return }
    pending = nil; writeTimeout?.cancel(); writeTimeout = nil; promise.resolve(nil)
  }
}
