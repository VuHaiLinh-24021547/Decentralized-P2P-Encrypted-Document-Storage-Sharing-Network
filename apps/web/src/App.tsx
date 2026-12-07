import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { getPublicClient, getWalletClient } from "wagmi/actions";
import { DocumentDetail, formatBytes, formatTime, shortAddr } from "./DocumentDetail";
import { LOCAL_ACCOUNTS, createLocalClients, signIn, wagmiConfig, type Session } from "./auth";
import { chain } from "./config";
import { listOwned, listShared, upload, type VaultDoc } from "./vault";

const errMsg = (e: unknown) =>
  e && typeof e === "object" && "shortMessage" in e && typeof e.shortMessage === "string"
    ? e.shortMessage
    : e instanceof Error
      ? e.message
      : String(e);

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<"owned" | "shared">("owned");
  const [owned, setOwned] = useState<VaultDoc[]>([]);
  const [shared, setShared] = useState<VaultDoc[]>([]);
  const [selectedId, setSelectedId] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { address: walletAddr, chainId: walletChainId } = useAccount();
  const { connectors, connectAsync } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();

  const refresh = useCallback(async (s: Session) => {
    const [o, sh] = await Promise.all([listOwned(s.ctx), listShared(s.ctx)]);
    setOwned(o);
    setShared(sh);
  }, []);

  useEffect(() => {
    if (!session) return;
    refresh(session).catch((e) => setError(errMsg(e)));
  }, [session, refresh]);

  async function handleInjectedSignIn() {
    setError(null);
    setBusy("Connecting wallet");
    try {
      let addr = walletAddr;
      if (!addr) {
        const injectedConnector = connectors[0];
        if (!injectedConnector) throw new Error("No browser wallet detected");
        const res = await connectAsync({ connector: injectedConnector, chainId: chain.id });
        addr = res.accounts[0];
      } else if (walletChainId !== chain.id) {
        await switchChainAsync({ chainId: chain.id });
      }
      const pub = getPublicClient(wagmiConfig, { chainId: chain.id });
      const wallet = await getWalletClient(wagmiConfig, { chainId: chain.id });
      if (!pub || !wallet) throw new Error("Wallet client unavailable");
      const s = await signIn(pub, wallet, addr, setBusy);
      setSession(s);
      setSelectedId(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function handleLocalSignIn(index: number) {
    setError(null);
    setBusy("Signing in");
    try {
      const { pub, wallet, account, label } = createLocalClients(index);
      const s = await signIn(pub, wallet, account, setBusy, label);
      setSession(s);
      setSelectedId(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  function handleSignOut() {
    if (walletAddr) disconnect();
    setSession(null);
    setOwned([]);
    setShared([]);
    setSelectedId(null);
    setError(null);
  }

  async function handleUpload(file: File) {
    if (!session) return;
    setError(null);
    setBusy("Starting upload");
    try {
      const id = await upload(session.ctx, file, setBusy);
      await refresh(session);
      setSelectedId(id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const allDocs = [...owned, ...shared];
  const selectedDoc = selectedId !== null ? allDocs.find((d) => d.id === selectedId) ?? null : null;
  const visibleDocs = view === "owned" ? owned : shared;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-[var(--surface)] border-b border-[var(--line)]">
        <div className="max-w-5xl mx-auto px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="text-base font-semibold tracking-tight cursor-pointer"
            >
              dVault
            </button>
            <span className="text-xs text-[var(--muted)]">{chain.name}</span>
            {session && (
              <nav className="flex items-center gap-1 ml-2">
                <button
                  type="button"
                  onClick={() => {
                    setView("owned");
                    setSelectedId(null);
                  }}
                  className={`px-3 py-1.5 text-sm rounded-md cursor-pointer ${
                    view === "owned" && !selectedDoc ? "bg-[var(--bg)] font-medium text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  My Vault ({owned.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setView("shared");
                    setSelectedId(null);
                  }}
                  className={`px-3 py-1.5 text-sm rounded-md cursor-pointer ${
                    view === "shared" && !selectedDoc ? "bg-[var(--bg)] font-medium text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Shared with me ({shared.length})
                </button>
              </nav>
            )}
          </div>

          {session && (
            <div className="flex items-center gap-3 text-xs">
              <span className="mono text-[var(--muted)]" title={session.did}>
                {session.label ? `${session.label} · ` : ""}
                {shortAddr(session.ctx.account)}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="px-2.5 py-1 rounded-md border border-[var(--line)] hover:bg-[var(--bg)] text-[var(--ink)] cursor-pointer"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-6 py-8 flex-1">
        {!session ? (
          <div className="max-w-lg mx-auto mt-10 bg-[var(--surface)] border border-[var(--line)] rounded-md p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight">Encrypted P2P Document Vault</h1>
              <p className="text-sm text-[var(--muted)] leading-relaxed">
                Files are encrypted locally with AES-256-GCM before upload to IPFS. Access control and audit logs live
                on-chain, and sharing uses 2-of-3 Umbral proxy re-encryption.
              </p>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleInjectedSignIn}
                className="w-full py-2.5 px-4 text-sm font-medium rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                {walletAddr ? `Sign in with ${shortAddr(walletAddr)}` : "Connect Browser Wallet"}
              </button>

              {LOCAL_ACCOUNTS.length > 0 && (
                <div className="pt-4 border-t border-[var(--line)] space-y-2.5">
                  <p className="text-xs text-[var(--muted)]">
                    Or sign in with a local Hardhat account (runs EIP-4361 SIWE and key derivation locally):
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {LOCAL_ACCOUNTS.map((a) => (
                      <button
                        key={a.label}
                        type="button"
                        disabled={busy !== null}
                        onClick={() => handleLocalSignIn(a.index)}
                        className="py-2 px-3 text-left rounded-md border border-[var(--line)] hover:bg-[var(--bg)] disabled:opacity-50 cursor-pointer"
                      >
                        <div className="text-sm font-medium">{a.label}</div>
                        <div className="mono text-[11px] text-[var(--muted)]">{shortAddr(a.account.address)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {busy && <p className="text-sm text-[var(--accent)]">{busy}…</p>}
            {error && <p className="text-sm text-[var(--danger)] break-words">{error}</p>}
          </div>
        ) : selectedDoc ? (
          <DocumentDetail
            ctx={session.ctx}
            doc={selectedDoc}
            onBack={() => setSelectedId(null)}
            onChanged={() => refresh(session)}
          />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
              <span className="mono break-all">DID: {session.did}</span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => refresh(session).catch((e) => setError(e instanceof Error ? e.message : String(e)))}
                className="underline hover:text-[var(--ink)] cursor-pointer"
              >
                Refresh
              </button>
            </div>

            {view === "owned" && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files[0];
                  if (file) handleUpload(file);
                }}
                className={`bg-[var(--surface)] border border-dashed rounded-md p-6 text-center transition-colors ${
                  dragging ? "border-[var(--accent)] bg-emerald-50/40" : "border-[var(--line)]"
                }`}
              >
                <input
                  ref={fileInput}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUpload(file);
                    e.target.value = "";
                  }}
                />
                <p className="text-sm font-medium">Drop a file here to encrypt and store on IPFS</p>
                <p className="text-xs text-[var(--muted)] mt-1">
                  Encrypted in 256 KB AES-GCM chunks in your browser. Neither the chain nor IPFS sees the filename or contents.
                </p>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => fileInput.current?.click()}
                  className="mt-4 px-4 py-2 text-sm font-medium rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  Choose file
                </button>
              </div>
            )}

            {busy && <p className="text-sm text-[var(--accent)]">{busy}…</p>}
            {error && <p className="text-sm text-[var(--danger)] break-words">{error}</p>}

            <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md overflow-hidden">
              {visibleDocs.length === 0 ? (
                <div className="p-8 text-center text-sm text-[var(--muted)]">
                  {view === "owned"
                    ? "No documents uploaded yet."
                    : "No active documents have been shared with this account."}
                </div>
              ) : (
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-xs text-[var(--muted)] bg-[var(--bg)]/50">
                      <th className="py-2.5 px-4 font-medium">Document</th>
                      <th className="py-2.5 px-4 font-medium">Size</th>
                      {view === "shared" && <th className="py-2.5 px-4 font-medium">Owner</th>}
                      <th className="py-2.5 px-4 font-medium">CID</th>
                      <th className="py-2.5 px-4 font-medium">Uploaded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {visibleDocs.map((doc) => (
                      <tr
                        key={doc.id.toString()}
                        onClick={() => setSelectedId(doc.id)}
                        className="hover:bg-[var(--bg)]/60 cursor-pointer"
                      >
                        <td className="py-3 px-4 font-medium">
                          {doc.meta ? doc.meta.name : `Document #${doc.id.toString()} (locked)`}
                        </td>
                        <td className="py-3 px-4 text-xs text-[var(--muted)]">
                          {doc.meta ? formatBytes(doc.meta.size) : "—"}
                        </td>
                        {view === "shared" && (
                          <td className="py-3 px-4 mono text-xs text-[var(--muted)]">{shortAddr(doc.owner)}</td>
                        )}
                        <td className="py-3 px-4 mono text-xs text-[var(--muted)]">{shortAddr(doc.cid)}</td>
                        <td className="py-3 px-4 text-xs text-[var(--muted)]">{formatTime(doc.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
