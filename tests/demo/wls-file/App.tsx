import { useState } from "react";
import { useDemo } from "./use-demo";

const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
const short = (value: string, size = 18) => value.length > size ? `${value.slice(0, size)}…` : value;

function stateTone(state: string) {
  if (state === "included" || state === "acknowledged" || state === "receipted") return "good";
  if (state === "cancelled") return "bad";
  if (state === "admitted") return "warn";
  return "neutral";
}

export default function App() {
  const demo = useDemo();
  const [sourceMode, setSourceMode] = useState("example");
  const waiting = demo.checking || !!demo.error;

  function changeSourceMode(value: string) {
    setSourceMode(value);
    if (value === "example") demo.setSource(demo.example);
    if (value === "scratch") demo.setSource("// Write a WLS-CORE/1 program here.\n");
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">N∕OS</div>
            <div>
              <p className="brand-title">NexusOS · WLS file lab</p>
              <p className="brand-subtitle">A contained file-sharing protocol demonstration</p>
            </div>
          </div>
          <div className="safety-stamp">Synthetic · non-financial</div>
        </div>
      </header>

      <main className="main-wrap">
        {demo.readOnly && <div className="error-box" role="status">
          Read-only visual inspection. Use the isolated runner for transfer verification;
          this view cannot admit a transfer or write a receipt.
        </div>}
        <section className="intro-row" aria-labelledby="page-title">
          <div>
            <p className="eyebrow">WLS / capability path / demo 04</p>
            <h1 className="intro-title" id="page-title">Inspect the request.<br />Then decide to run it.</h1>
            <p className="intro-copy">
              Compile a small WLS program, bind it to a disposable local file, and explicitly run the
              staged request. The actual transfer controller handles admission, receiver acceptance,
              integrity, acknowledgement, and synthetic receipt recovery as separate steps.
            </p>
          </div>
          <aside className="profile-note">
            <strong>Independent receiver session</strong>
            Open this same harness in a separate browser profile and sign in as <b>Bob</b> before
            Alice sends. A new tab in the same profile shares its cookie and is not an independent
            receiver session.
          </aside>
        </section>

        <section className="sessionbar" aria-label="Synthetic session selector">
          <div className="session-label">Choose synthetic identity</div>
          <div className="session-controls">
            <span className="session-current">Active: {demo.actor || (demo.checking ? "checking…" : "none")}</span>
            {(["alice", "bob", "mallory"] as const).map((actor) => (
              <button
                className="session-button"
                type="button"
                key={actor}
                data-testid={`session-${actor}`}
                aria-pressed={demo.actor === actor}
                onClick={() => void demo.signIn(actor)}
              >
                {actor[0].toUpperCase() + actor.slice(1)}
              </button>
            ))}
          </div>
        </section>

        {demo.error && (
          <div className="error-box" role="alert" data-testid="error">
            <div><strong>Evidence or action unavailable</strong>{demo.error}</div>
            <button className="button small danger" type="button" onClick={() => void demo.refresh()}>
              Retry refresh
            </button>
          </div>
        )}

        <div className="workspace-grid">
          <div className="stack">
            <section className="panel" aria-labelledby="request-title">
              <div className="panel-head">
                <div className="panel-heading">
                  <p className="panel-index">01 / author & bind</p>
                  <h2 className="panel-title" id="request-title">WLS request workbench</h2>
                  <p className="panel-desc">The file selection is local to this session. The recipient is fixed explicitly to Bob.</p>
                </div>
                <span className="status-pill neutral">max 64 KiB</span>
              </div>
              <div className="panel-body">
                <div className="source-picker">
                  <div>
                    <label className="field-label" htmlFor="source-mode">Source template</label>
                    <select
                      className="control"
                      id="source-mode"
                      value={sourceMode}
                      onChange={(event) => changeSourceMode(event.target.value)}
                    >
                      <option value="example">Capability request example</option>
                      <option value="scratch">Blank scratch source</option>
                      <option value="custom">Custom source (editing)</option>
                    </select>
                  </div>
                  <button className="button secondary" type="button" onClick={() => changeSourceMode("example")}>
                    Restore example
                  </button>
                </div>

                <label className="field-label" htmlFor="wls-source" style={{ marginTop: 15 }}>WLS-CORE/1 source</label>
                <textarea
                  id="wls-source"
                  className="source-editor"
                  data-testid="source"
                  spellCheck={false}
                  value={demo.source}
                  onChange={(event) => {
                    setSourceMode("custom");
                    demo.setSource(event.target.value);
                  }}
                  aria-describedby="source-hint"
                />
                <p className="hint" id="source-hint">Compilation inspects the program only. It cannot admit a transfer; Run is a separate, explicit action.</p>
                <div className="compile-bar">
                  <span className={`compile-state ${demo.bytecode ? "ready" : ""}`}>
                    {demo.bytecode ? "COMPILED SOURCE MATCHES" : "NOT COMPILED"}
                  </span>
                  <button className="button secondary" type="button" onClick={() => demo.compile()} data-testid="compile">
                    Compile source
                  </button>
                </div>

                <div style={{ marginTop: 20 }}>
                  <label className="field-label" htmlFor="selected-file">Synthetic file · recipient: Bob</label>
                  <div className="file-drop">
                    <div className="file-symbol" aria-hidden="true">FILE</div>
                    <div className="file-meta">
                      <strong>{demo.selection ? demo.selection.name : "No file selected"}</strong>
                      <span>{demo.selection ? `${formatBytes(demo.selection.size)} · recipient ${demo.selection.recipient}` : "Choose a non-empty local test file, 64 KiB maximum"}</span>
                    </div>
                    <input
                      id="selected-file"
                      className="file-input"
                      type="file"
                      data-testid="file"
                      key={demo.actor}
                      aria-label="Choose synthetic file up to 64 KiB"
                      onChange={(event) => void demo.selectFile(event.target.files?.[0])}
                    />
                  </div>
                  {demo.selection && (
                    <div className="digest-line"><b>SHA-256 binding</b> · {demo.selection.digest}</div>
                  )}
                  <label className="permission-check">
                    <input
                      type="checkbox"
                      data-testid="permission"
                      checked={demo.permission}
                      onChange={(event) => demo.setPermission(event.target.checked)}
                    />
                    <span>I authorize this synthetic file request to be staged for Bob by the local WLS host capability.</span>
                  </label>
                  <div className="run-row">
                    <span className="run-note">No request is admitted until this explicit run. The WLS VM and host VM must both halt successfully.</span>
                    <button
                      className="button run-button"
                      type="button"
                      data-testid="run"
                      disabled={!demo.canRun || !demo.actor || demo.checking}
                      onClick={() => void demo.run()}
                    >
                      Run request for Bob
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section className="panel" aria-labelledby="bytecode-title">
              <div className="panel-head">
                <div className="panel-heading">
                  <p className="panel-index">02 / inspect</p>
                  <h2 className="panel-title" id="bytecode-title">Bytecode inspector</h2>
                  <p className="panel-desc">Review the compiled instruction sequence before authorizing execution.</p>
                </div>
                {demo.bytecode && <span className="status-pill good">ready</span>}
              </div>
              <div className="panel-body">
                {demo.bytecode
                  ? <pre className="codebox" data-testid="bytecode" aria-label="Compiled WLS bytecode">{demo.bytecode}</pre>
                  : <div className="empty-code" data-testid="bytecode">Compile source to inspect instructions</div>}
                <div className="inspector-foot">
                  <span>PROFILE · WLS-CORE/1</span>
                  <span>CAPABILITY · demo.request_file/1</span>
                </div>
              </div>
            </section>
          </div>

          <div className="stack">
            <section className="panel" aria-labelledby="operations-title">
              <div className="panel-head">
                <div className="panel-heading">
                  <p className="panel-index">03 / private evidence</p>
                  <h2 className="panel-title" id="operations-title">Transfer operations</h2>
                  <p className="panel-desc">Private operation state, transport, receiver approval, local integrity, and explicit acknowledgement.</p>
                </div>
                <button className="button quiet small" type="button" onClick={() => void demo.refresh()} data-testid="refresh" aria-label="Refresh operation and block evidence">
                  Refresh
                </button>
              </div>
              <div className="panel-body">
                {waiting ? (
                  <div className="loading-skeleton" aria-label={demo.error ? "Evidence hidden because refresh failed" : "Loading private evidence"} aria-busy="true">
                    <div className="skeleton-line" /><div className="skeleton-line" /><div className="skeleton-line" />
                    {demo.error && <p className="hint">Previous private results are hidden until evidence is available again.</p>}
                  </div>
                ) : demo.operations.length === 0 ? (
                  <div className="empty-state">
                    <strong>No private operations in this session</strong>
                    <p>Run a compiled, authorized request as Alice, or switch to Bob after Alice sends to review a receiver offer.</p>
                  </div>
                ) : (
                  <div className="operation-list">
                    {demo.operations.map((operation) => {
                      const local = demo.local[operation.id];
                      const isRecipient = demo.actor === operation.recipient;
                      const isSender = demo.actor === operation.sender;
                      const canAccept = isRecipient && operation.state === "admitted" && !operation.acceptedAt;
                      const canAcknowledge = isRecipient && operation.state !== "acknowledged" &&
                        operation.state !== "receipted" && operation.state !== "included" && operation.state !== "cancelled";
                      const canRecover = isSender && !!operation.acknowledgedAt && operation.state !== "included";
                      const canCancel = (isSender || isRecipient) && !operation.acknowledgedAt && operation.state !== "cancelled";
                      const progress = Math.max(0, Math.min(100, local?.progress || 0));
                      return (
                        <article className="operation-card" key={operation.id} data-testid={`operation-${operation.id}`} data-state={operation.state}>
                          <div className="operation-top">
                            <div className="operation-name">
                              <strong>{operation.name}</strong>
                              <span>{short(operation.id, 26)} · {formatBytes(operation.size)}</span>
                            </div>
                            <span className={`status-pill ${stateTone(operation.state)}`}>{operation.state}</span>
                          </div>
                          <div className="operation-body">
                            <dl className="operation-facts">
                              <div><dt>Direction</dt><dd>{operation.sender} → {operation.recipient}</dd></div>
                              <div><dt>VM halt cycles</dt><dd>{operation.cycles} · admitted after halt</dd></div>
                              <div><dt>Execution profile</dt><dd>{operation.profile}</dd></div>
                              <div><dt>Program commitment</dt><dd>{operation.programHash}</dd></div>
                              <div><dt>Accepted by Bob</dt><dd>{operation.acceptedAt ? new Date(operation.acceptedAt).toLocaleString() : "Awaiting receiver acceptance"}</dd></div>
                              <div><dt>Integrity</dt><dd>{local?.verified ? "Verified locally · acknowledgement separate" : operation.verifiedAt ? "Verified evidence recorded" : "Not verified on this session"}</dd></div>
                              {operation.acknowledgedAt && <div><dt>Durable acknowledgement</dt><dd>{new Date(operation.acknowledgedAt).toLocaleString()}</dd></div>}
                              {operation.receiptId && <div><dt>Receipt ID</dt><dd>{operation.receiptId}</dd></div>}
                              {operation.block && <div><dt>Test record inclusion</dt><dd>
                                <a className="block-link" data-testid={`inclusion-${operation.id}`} href={`#demo-block-${operation.block.id}`}>
                                  Block {operation.block.number} · {operation.block.integrity === "checked_test_inclusion" ? "checked test inclusion" : "tampered / unavailable"}
                                </a>
                              </dd></div>}
                            </dl>
                            {local && (
                              <div className="transfer-track" aria-label={`Transfer ${progress}%: ${local.status}`}>
                                <span>{local.status}</span>
                                <div className="progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
                                <span>{progress}%</span>
                              </div>
                            )}
                            {canAccept && (
                              <div className="operation-actions">
                                <button className="button small" type="button" data-testid={`accept-${operation.id}`} onClick={() => void demo.accept(operation.id)}>
                                  Accept as Bob
                                </button>
                              </div>
                            )}
                            {canAcknowledge && (
                              <div className="operation-actions">
                                <button
                                  className="button small"
                                  type="button"
                                  data-testid={`acknowledge-${operation.id}`}
                                  disabled={!local?.verified || !operation.ackToken}
                                  onClick={() => void demo.acknowledge(operation.id)}
                                >
                                  Explicitly acknowledge
                                </button>
                                {!local?.verified && <span className="hint">Available only after this receiver verifies the file locally.</span>}
                                {local?.verified && !operation.ackToken && <span className="hint">Waiting for the acknowledgement token.</span>}
                              </div>
                            )}
                            {local?.url && (
                              <a className="block-link" href={local.url} download={operation.name}>Download locally verified file</a>
                            )}
                            {(canRecover || canCancel) && (
                              <div className="operation-actions">
                                {canRecover && (
                                  <button className="button small secondary" type="button" data-testid={`recover-${operation.id}`} onClick={() => void demo.recover(operation.id)}>
                                    Resume receipt recording
                                  </button>
                                )}
                                {canCancel && (
                                  <button className="button small danger" type="button" data-testid={`cancel-${operation.id}`} onClick={() => void demo.cancel(operation.id)}>
                                    Cancel before acknowledgement
                                  </button>
                                )}
                              </div>
                            )}
                            <p className="hint">Local integrity verification is not acknowledgement. A durable acknowledgement is not proof of ownership, payment, consensus, or human satisfaction.</p>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <section className="panel" aria-labelledby="public-title">
              <div className="panel-head">
                <div className="panel-heading">
                  <p className="panel-index">04 / public synthetic evidence</p>
                  <h2 className="panel-title" id="public-title">Explorer · receipt linkage</h2>
                  <p className="panel-desc">Public block commitments are a separate view from private transfer operations.</p>
                </div>
              </div>
              <div className="panel-body">
                <div className="fault-row">
                  <div>
                    <label className="field-label" htmlFor="fault-mode">Recovery fault injection</label>
                    <p className="fault-description">Choose a synthetic receipt or inclusion fault before recovery. This only demonstrates evidence handling.</p>
                  </div>
                  <select
                    className="control"
                    id="fault-mode"
                    data-testid="fault"
                    value={demo.fault}
                    onChange={(event) => void demo.chooseFault(event.target.value)}
                  >
                    <option value="none">None</option>
                    <option value="receipt">Receipt unavailable</option>
                    <option value="inclusion">Inclusion tampered / unavailable</option>
                  </select>
                </div>
                <div className="warning-box">
                  <strong>Synthetic explorer only.</strong> Checked inclusion means only that this harness checked the recorded block linkage. It does not establish monetary value, consensus, ownership, payment, file content claims, or human satisfaction.
                </div>
                <div style={{ marginTop: 14 }}>
                  {waiting ? (
                    <div className="loading-skeleton" aria-label="Loading public synthetic blocks" aria-busy="true">
                      <div className="skeleton-line" /><div className="skeleton-line" />
                    </div>
                  ) : demo.blocks.length === 0 ? (
                    <div className="empty-state">
                      <strong>No synthetic commitments recorded</strong>
                      <p>After an acknowledged operation, receipt recovery can resume recording and later expose its checked block linkage here.</p>
                    </div>
                  ) : (
                    <div className="blocks-wrap">
                      {demo.blocks.map((block) => (
                        <article className="block-card" key={block.id} id={`demo-block-${block.id}`} data-testid={`block-${block.id}`}>
                          <div className="block-head">
                            <strong>BLOCK {block.number}</strong>
                            <span className={`status-pill ${block.integrity === "checked_test_inclusion" ? "good" : "bad"}`}>
                              {block.integrity === "checked_test_inclusion" ? "checked test inclusion" : "tampered / unavailable"}
                            </span>
                          </div>
                          {block.integrity !== "checked_test_inclusion" && (
                            <div className="warning-box" role="status" style={{ marginBottom: 10 }}>
                              Inclusion evidence is tampered or unavailable. Do not treat this block as a verified inclusion.
                            </div>
                          )}
                          <div className="block-fields">
                            <div className="block-field"><span>Commitment</span><span>{block.commitment}</span></div>
                            <div className="block-field"><span>Block hash</span><span>{block.hash}</span></div>
                            <div className="block-field"><span>Previous</span><span>{block.previousHash}</span></div>
                            <div className="block-field"><span>Record</span><span>{block.kind} · version {block.version} · {short(block.id, 32)}</span></div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="footer-note">
        <strong>Sandbox boundary:</strong> Synthetic identities and disposable harness storage; no real wallet, payment, or external services.
        A browser-local download link is not a durable archive. Use test files only.
      </footer>
    </div>
  );
}
