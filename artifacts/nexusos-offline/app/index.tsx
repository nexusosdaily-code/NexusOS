import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Image, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { bleRole, pilotUnavailable } from "@/lib/native";
import { usePilot } from "@/lib/use-pilot";
import { queueId } from "@/lib/vault";
import { offlineDigest, OFFLINE_PROFILE, OFFLINE_SOURCE } from "../../../shared/wls-offline";
import { WLS_OFFLINE_DEVICE_LINK, WLS_OFFLINE_RECEIPTS_LINK } from "../../../shared/wls-offline-links";

// WLS Files uses the sage workspace palette; the mark and Inter are shared with NexusOS.
const c = {
  background: "#edf3eb", card: "#f9fbf7", ink: "#203b30", muted: "#526d5b", border: "#cbd9cd",
  tint: "#275e45", light: "#e3eee2", code: "#203a30", codeText: "#d6e8d9",
  white: "#f5faf4", warning: "#874e39", warningSurface: "#fff2e9",
};
type Icon = React.ComponentProps<typeof Feather>["name"];
type Screen = "Nearby" | "Receipts" | "Device";
const tabs: { text: Screen; icon: Icon }[] = [
  { text: "Nearby", icon: "bluetooth" }, { text: "Receipts", icon: "file-text" }, { text: "Device", icon: "smartphone" },
];
const date = (value: string | number) => new Date(value).toLocaleString();
const pilotRole = Platform.OS === "web" ? "Native pilot" : bleRole === "central" ? "Galaxy · BLE central" : "iPad · BLE peripheral";

function Button({ title, onPress, icon, secondary, disabled, testID }: {
  title: string; onPress(): void; icon: Icon; secondary?: boolean; disabled?: boolean; testID: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} testID={testID}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [s.button, secondary && s.secondary, (pressed || disabled) && s.faded]}>
    <Feather name={icon} size={17} color={secondary ? c.tint : c.white} />
    <Text style={[s.buttonText, secondary && s.secondaryText]}>{title}</Text>
  </Pressable>;
}
function Panel({ label, title, icon, children }: { label: string; title: string; icon: Icon; children: ReactNode }) {
  return <View style={s.card}>
    <View style={s.panelHeading}>
      <View style={s.badgeIcon}><Feather name={icon} color={c.tint} size={20} /></View>
      <View style={s.expand}><Text style={s.eyebrow}>{label}</Text><Text accessibilityRole="header" style={s.cardTitle}>{title}</Text></View>
    </View>
    {children}
  </View>;
}
function Field({ title, value }: { title: string; value: string }) {
  return <View style={s.field}><Text style={s.eyebrow}>{title}</Text><Text selectable style={s.value}>{value}</Text></View>;
}

export default function OfflineSharing() {
  const p = usePilot();
  const [tab, setTab] = useState<Screen>("Nearby");
  useEffect(() => {
    if (Platform.OS === "web") return;
    let mounted = true;
    const openTab = (url: string | null | undefined) => {
      // A launch link selects a tab only. It never initiates a lookup, sync, or transfer.
      if (!mounted) return;
      if (url === WLS_OFFLINE_RECEIPTS_LINK) setTab("Receipts");
      if (url === WLS_OFFLINE_DEVICE_LINK) setTab("Device");
    };
    const subscription = Linking.addEventListener("url", ({ url }) => openTab(url));
    void Linking.getInitialURL().then(openTab, () => { /* Tabs remain selectable manually. */ });
    return () => { mounted = false; subscription.remove(); };
  }, []);
  const [peerId, setPeerId] = useState("");
  const [address, setAddress] = useState("");
  const [receiptId, setReceiptId] = useState("");
  const identity = p.snapshot?.identity;
  const peer = p.snapshot?.peer;
  const prepared = !pilotUnavailable && !!identity && !!peer && Date.now() < Math.min(identity.expires, peer.expires);
  const disallow = p.busy || !!pilotUnavailable;
  const known = new Set(p.snapshot?.queue.filter(row => row.status === "saved").map(queueId));
  return <SafeAreaView style={s.root}>
    <KeyboardAwareScrollViewCompat keyboardShouldPersistTaps="handled" bottomOffset={24} contentContainerStyle={s.scroll}>
      <View style={s.content}>
        <View style={s.brand}>
          <Image source={require("../assets/images/icon.png")} accessible={false} style={s.mark} />
          <Text style={s.wordmark}>NEXUSOS</Text>
          <View style={s.rule} />
          <Text style={s.eyebrow}>WLS FILES</Text>
        </View>
        <View style={s.hero}>
          <View style={s.heroText}>
            <Text style={s.eyebrow}>FOREGROUND PILOT</Text>
            <Text style={s.title} accessibilityRole="header">Offline Sharing</Text>
            <Text style={s.body}>Send a file over Bluetooth. Save its private receipt when either device reconnects.</Text>
          </View>
          <View style={s.heroIcon} accessible={false}><Feather name="bluetooth" size={29} color={c.tint} /></View>
        </View>
        <View style={s.pills}>
          <Text style={s.pill}>BLE ONLY · 64 KiB MAX</Text><Text style={s.pill}>{pilotRole}</Text>
        </View>
        <View style={s.tabs} accessibilityRole="tablist">
          {tabs.map(item => <Pressable key={item.text} accessibilityRole="tab" accessibilityState={{ selected: tab === item.text }}
            testID={`tab-${item.text.toLowerCase()}`} onPress={() => setTab(item.text)}
            style={[s.tab, tab === item.text && s.activeTab]}>
            <Feather size={16} name={item.icon} color={c.tint} /><Text style={s.tabText}>{item.text}</Text>
          </Pressable>)}
        </View>
        {pilotUnavailable && <View style={s.notice}>
          <Text style={s.label}>Nearby sharing unavailable</Text>
          <Text style={s.body}>{pilotUnavailable} There is no alternate transfer method in the pilot.</Text>
        </View>}
        {p.message && <Text style={s.notice} accessibilityRole="alert">{p.message}</Text>}
        {p.signInRequired && <View style={s.notice}>
          <Text style={s.label}>Sign in again to sync</Text>
          <Text style={s.body}>Your local delivery and queued evidence have not changed.</Text>
          <Button title="Go to device sign-in" icon="log-in" testID="resume-sign-in" secondary onPress={() => setTab("Device")} />
        </View>}
        {tab === "Nearby" && <>
          <Panel label="01 · PREPARE" title="Nearby file transfer" icon="radio">
            <Text style={s.body}>Use two separate NexusOS accounts and an agreed non-sensitive file. Enrol and prepare each other online first.</Text>
            <Field title="Prepared peer" value={peer?.address ?? "No peer prepared"} />
            <Field title="Selected file" value={p.selected ? `${p.selected.name} · ${p.selected.bytes.length.toLocaleString()} bytes` : "No file selected"} />
            {p.selected && <Field title="Local SHA-256" value={offlineDigest(p.selected.bytes)} />}
            {!prepared && !pilotUnavailable && <Text style={s.small}>{identity && peer ? "Enrolment or peer preparation expired. Renew it online." : "Enrol this device and prepare its peer while online before starting nearby transfer."}</Text>}
            {!prepared && <Button title="Prepare devices" icon="settings" testID="prepare-devices" secondary onPress={() => setTab("Device")} />}
            <Button title="Choose a local file" icon="folder" testID="choose-file" secondary disabled={disallow || !prepared} onPress={p.chooseFile} />
            <View style={s.buttonRow}>
              <Button title="Offer file" icon="upload" testID="offer-file" disabled={disallow || !prepared || !p.selected} onPress={() => void p.start(true)} />
              <Button title="Wait for a file" icon="download" testID="wait-for-file" secondary disabled={disallow || !prepared} onPress={() => void p.start(false)} />
            </View>
            <Text style={s.small}>Start the iPad first, in either file direction. It always advertises; the Galaxy always connects. Keep both apps open.</Text>
          </Panel>
          {p.stage && <Panel label="02 · TRANSFER" title={p.stage} icon="activity">
            {p.progress && p.canCancel && <Text style={s.body}>{p.progress.bytes.toLocaleString()} of {p.progress.total.toLocaleString()} bytes</Text>}
            {!p.canCancel && <Button title="Open receipt queue" icon="file-text" secondary testID="open-queued-operation" onPress={() => setTab("Receipts")} />}
            {p.prompt && <>
              <Field title={p.prompt.action === "approve" ? "Verified recipient" : "Verified sender"} value={peer?.address ?? "Unavailable"} />
              <Field title="File and exact size" value={`${p.prompt.operation.name} · ${p.prompt.operation.size.toLocaleString()} bytes`} />
              <Field title="SHA-256" value={p.prompt.operation.digest} />
              <Field title="WLS program hash" value={p.prompt.operation.programHash} />
              <Field title="Operation ID" value={p.prompt.operation.id} />
              <Text style={s.code}>{OFFLINE_SOURCE}</Text>
              <Button title={{ approve: "Approve this exact WLS operation", accept: "Accept this file", acknowledge: "Acknowledge verified bytes" }[p.prompt.action]}
                icon="check" testID={p.prompt.action} onPress={p.approve} />
            </>}
            {p.canCancel && <Button title="Cancel nearby transfer" icon="x" secondary testID="cancel-transfer" onPress={p.cancel} />}
          </Panel>}
          {p.delivered && <Panel label="LOCAL BYTE CHECK" title="Verified on this device" icon="check-circle">
            <Field title="Received file" value={`${p.delivered.file.name} · ${p.delivered.file.bytes.length.toLocaleString()} bytes`} />
            <Field title="Independently calculated SHA-256" value={p.delivered.digest} />
            <Field title="Operation ID" value={p.delivered.id} />
            <Text style={s.body}>The bytes remain verified even if the server cannot save the receipt. Save a copy before closing the app.</Text>
            <Button title="Save or export received file" icon="share" testID="export-file" disabled={p.busy} onPress={p.exportFile} />
          </Panel>}
        </>}
        {tab === "Receipts" && <>
          <Panel label="PRIVATE EVIDENCE" title="Receipt queue" icon="lock">
            <Text style={s.body}>The encrypted queue holds signed evidence only, never the file. Sync does not publish a block.</Text>
            <Button title={p.syncing ? "Checking…" : "Check and sync receipts"} icon="refresh-cw" testID="sync-receipts"
              disabled={disallow || p.syncing || !identity} onPress={() => void p.sync(true)} />
            {p.syncMessage && <Text accessibilityLiveRegion="polite" style={s.small}>{p.syncMessage}</Text>}
            {!p.snapshot?.queue.length && <Text style={s.small}>No completed transfers saved on this device.</Text>}
            <TextInput testID="receipt-id" accessibilityLabel="Private receipt ID" value={receiptId} onChangeText={setReceiptId}
              autoCapitalize="none" autoCorrect={false} maxLength={36} placeholder="Original private receipt ID" placeholderTextColor={c.muted} style={s.input} />
            <Button title="Find receipt by ID" icon="search" testID="lookup-receipt" secondary disabled={disallow || !identity || !receiptId}
              onPress={() => p.lookupReceipt(receiptId)} />
          </Panel>
          {p.receipt && <Panel label="PREVIOUSLY CONFIRMED PRIVATE RECEIPT" title={p.receipt.name} icon="file-text">
            <Field title="Receipt ID" value={p.receipt.receiptId} /><Field title="Operation ID" value={p.receipt.id} />
            <Field title="File SHA-256" value={p.receipt.digest} />
            <Field title="Server accepted" value={date(p.receipt.serverAcceptedAt)} />
            <Field title="Device-reported sender approval" value={date(p.receipt.deviceReported.approved)} />
            <Field title="Device-reported recipient acceptance" value={date(p.receipt.deviceReported.accepted)} />
            <Field title="Device-reported byte verification" value={date(p.receipt.deviceReported.verified)} />
            <Field title="Device-reported acknowledgement" value={date(p.receipt.deviceReported.acknowledged)} />
            <Field title="WLS profile" value={`${p.receipt.profile} · ${p.receipt.cycles} cycles`} />
            <Field title="WLS program hash" value={p.receipt.programHash} />
            <Text style={s.small}>This copy does not report current public inclusion. Open WLS Files while connected for the latest receipt status.</Text>
            <Button title="Open this receipt in WLS Files" icon="external-link" testID="open-wls-files-receipt" secondary
              disabled={p.busy} onPress={() => p.openWebReceipt(p.receipt!.receiptId)} />
            <Button title="Close receipt" icon="x" testID="close-receipt" secondary onPress={p.closeReceipt} />
          </Panel>}
          {p.snapshot?.queue.map(row => {
            const receiver = row.status === "saved" ? row.localRole === "recipient" : identity?.account === row.evidence.operation.recipientAccount;
            const status = row.status === "saved" ? "Private receipt saved" : row.status === "review" ? "Sync rejected · needs review" : "Waiting to sync";
            const file = row.status === "saved" ? row.receipt : row.evidence.operation;
            return <Panel key={queueId(row)} label={receiver ? "Verified on this device" : "Recipient acknowledgement verified"}
              title={status} icon={row.status === "review" ? "alert-circle" : "file-text"}>
              <Field title="File" value={`${file.name} · ${file.size.toLocaleString()} bytes`} />
              <Field title="Operation ID" value={queueId(row)} />
              {row.status === "saved" && <Text style={s.small}>Previously confirmed by NexusOS; this local copy does not check inclusion.</Text>}
              {row.status === "waiting" && <Text style={s.small}>Retry from this queue. You do not need to select or send the file again.</Text>}
              {row.status === "review" && <Text style={s.notice}>{row.reason} Local delivery has not changed.</Text>}
              {row.status === "review" && <Button title="Remove reviewed copy" icon="trash-2" secondary disabled={disallow}
                testID={`remove-${queueId(row)}`} onPress={() => Alert.alert("Remove local evidence?",
                  "This cannot be undone. It does not remove a saved file or affect the other device.", [
                    { text: "Keep", style: "cancel" },
                    { text: "Remove", style: "destructive", onPress: () => void p.removeReviewedCopy(queueId(row)) },
                  ])} />}
              {row.status === "saved" && <Button title="Open private receipt" testID={`receipt-${row.receipt.receiptId}`}
                icon="external-link" secondary onPress={() => p.openReceipt(row.receipt)} />}
            </Panel>;
          })}
          {p.remote.filter(value => !known.has(value.id)).map(value =>
            <Panel key={value.id} label="ACCOUNT RECEIPT · NO LOCAL BYTE CLAIM" title={value.name} icon="file-text">
              <Field title="Operation ID" value={value.id} />
              {p.remoteCheckedAt && <Field title="Last checked online" value={date(p.remoteCheckedAt)} />}
              <Button title="Open private receipt" icon="external-link" testID={`receipt-${value.receiptId}`} secondary onPress={() => p.openReceipt(value)} />
            </Panel>)}
        </>}
        {tab === "Device" && <>
          <Panel label="NEXUSOS ACCOUNT" title={identity ? "Enrolled device" : "Enrol this device"} icon="shield">
            <Text style={s.body}>Approve this companion in your existing NexusOS browser session. The app never asks for your wallet secret. Offline authority lasts 24 hours.</Text>
            {identity && <>
              <Field title="Your wave address" value={identity.address} />
              <Field title="Your device ID" value={identity.device} />
              <Field title="Offline enrolment expires" value={date(identity.expires)} />
            </>}
            {!p.pairing ? <>
              <Button title={identity ? "Enrol or renew" : "Start online enrolment"} icon="shield" testID="start-enrol"
                disabled={disallow || !p.snapshot} onPress={() => p.startPairing("enrol")} />
              {!!identity && <Button title="Sign in to sync only" icon="log-in" testID="start-resume" secondary
                disabled={disallow} onPress={() => p.startPairing("resume")} />}
            </> : <>
              <Field title="Enter this pairing code in your browser" value={p.pairing.confirmation} />
              <Button title="Open NexusOS approval" icon="external-link" testID="open-approval" disabled={disallow} onPress={p.openApproval} />
              <Button title="Finish sign-in" icon="check" testID="finish-sign-in" disabled={disallow} onPress={() => void p.finishPairing()} />
              <Button title="Cancel sign-in" icon="x" testID="cancel-sign-in" secondary disabled={disallow} onPress={p.clearPairing} />
            </>}
          </Panel>
          <Panel label="ONLINE PREPARATION" title="Prepare the other device" icon="users">
            <Text style={s.body}>Compare these details with the other device in person. Both participants must prepare each other before switching off Wi-Fi and mobile data.</Text>
            <Text style={s.eyebrow}>PEER WAVE ADDRESS</Text>
            <TextInput testID="peer-address" accessibilityLabel="Peer wave address" value={address} onChangeText={setAddress}
              autoCapitalize="none" autoCorrect={false} maxLength={600} placeholder="Exact registered wave address" placeholderTextColor={c.muted} style={s.input} />
            <Text style={s.eyebrow}>PEER DEVICE ID</Text>
            <TextInput testID="peer-id" accessibilityLabel="Peer device ID" value={peerId} onChangeText={setPeerId}
              autoCapitalize="none" autoCorrect={false} maxLength={36} placeholder="Shown on the other device" placeholderTextColor={c.muted} style={s.input} />
            <Button title="Prepare peer" icon="user-check" testID="prepare-peer" disabled={disallow || !identity || !address || !peerId}
              onPress={() => p.preparePeer(peerId, address)} />
            {peer && <Field title="Currently prepared" value={`${peer.address} · ${peer.device}`} />}
          </Panel>
        </>}
        {p.busy && !p.stage && <ActivityIndicator color={c.tint} accessibilityLabel="Working" />}
        <Text style={s.footer}>{OFFLINE_PROFILE} · Non-financial capability. No relay, network fallback or automatic public inclusion.</Text>
      </View>
    </KeyboardAwareScrollViewCompat>
  </SafeAreaView>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.background },
  scroll: { paddingHorizontal: 18, paddingTop: Platform.OS === "web" ? 67 : 14, paddingBottom: Platform.OS === "web" ? 34 : 20 },
  content: { width: "100%", maxWidth: 680, alignSelf: "center", gap: 15 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderColor: c.border },
  mark: { width: 27, height: 27, borderRadius: 6 },
  wordmark: { color: c.ink, fontFamily: "Inter_700Bold", fontSize: 13, letterSpacing: 1.6 },
  rule: { width: 1, height: 16, backgroundColor: c.border },
  hero: { flexDirection: "row", alignItems: "center", gap: 15, paddingTop: 4 },
  heroText: { flex: 1, gap: 7 },
  title: { color: c.ink, fontFamily: "Inter_700Bold", fontSize: 33, letterSpacing: -1.5 },
  heroIcon: { backgroundColor: c.light, borderWidth: 1, borderColor: c.border, borderRadius: 17, padding: 14 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: { color: c.tint, backgroundColor: c.light, borderColor: c.border, borderWidth: 1,
    borderRadius: 20, paddingVertical: 6, paddingHorizontal: 10, fontFamily: "Inter_600SemiBold", fontSize: 10 },
  tabs: { flexDirection: "row", borderColor: c.border, borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, minHeight: 44, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 5, borderRadius: 9 },
  activeTab: { backgroundColor: c.card },
  tabText: { color: c.tint, fontSize: 12, fontFamily: "Inter_600SemiBold" },
  card: { borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 15, backgroundColor: c.card, gap: 11 },
  panelHeading: { flexDirection: "row", alignItems: "center", gap: 11, paddingBottom: 9, borderBottomWidth: 1, borderColor: c.border },
  badgeIcon: { borderRadius: 10, padding: 9, backgroundColor: c.light },
  expand: { flex: 1, gap: 4 },
  cardTitle: { color: c.ink, fontSize: 18, fontFamily: "Inter_700Bold", letterSpacing: -.3 },
  eyebrow: { color: c.tint, fontFamily: "Inter_700Bold", fontSize: 10, letterSpacing: 1.05, textTransform: "uppercase" },
  label: { color: c.ink, fontFamily: "Inter_700Bold", fontSize: 14 },
  body: { color: c.muted, fontFamily: "Inter_400Regular", fontSize: 14, lineHeight: 21 },
  small: { color: c.muted, fontFamily: "Inter_400Regular", fontSize: 12, lineHeight: 18 },
  field: { gap: 4 },
  value: { color: c.ink, fontFamily: "Inter_500Medium", fontSize: 13, lineHeight: 20 },
  code: { backgroundColor: c.code, color: c.codeText, padding: 10, borderRadius: 8, fontSize: 11, lineHeight: 17,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, minHeight: 46,
    borderColor: c.tint, borderWidth: 1, borderRadius: 9, backgroundColor: c.tint, paddingVertical: 8, paddingHorizontal: 12 },
  buttonText: { color: c.white, fontFamily: "Inter_700Bold", fontSize: 13, flexShrink: 1 },
  secondary: { backgroundColor: c.light, borderColor: c.border },
  secondaryText: { color: c.tint },
  faded: { opacity: 0.55 },
  notice: { padding: 12, backgroundColor: c.warningSurface, borderRadius: 9, color: c.warning, fontSize: 13, gap: 7 },
  input: { borderColor: c.border, borderWidth: 1, borderRadius: 9, minHeight: 46, padding: 10, color: c.ink,
    fontFamily: "Inter_400Regular", fontSize: 13 },
  footer: { color: c.muted, fontFamily: "Inter_500Medium", fontSize: 11, lineHeight: 17 },
});
