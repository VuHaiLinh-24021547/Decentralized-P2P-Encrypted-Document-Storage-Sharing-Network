import { useCallback, useEffect, useState } from "react";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { LOCAL_ACCOUNTS } from "./auth";
import { PINATA_GATEWAY, PINATA_JWT, STORAGE_NODES, chain } from "./config";
import {
  auditTrail,
  download,
  listGrants,
  replicaCount,
  revoke,
  rotateKey,
  share,
  type AuditRow,
  type Ctx,
  type Grant,
  type VaultDoc,
} from "./vault";

const NO_EXPIRY = 18446744073709551615n;

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
export const formatTime = (sec: bigint) => new Date(Number(sec) * 1000).toLocaleString();

interface Props {
  ctx: Ctx;
  doc: VaultDoc;
  onBack: () => void;
  onChanged: () => Promise<void>;
}

export function DocumentDetail({ ctx, doc, onBack, onChanged }: Props) {
  const isOwner = getAddress(doc.owner) === ctx.account;
  const [tab, setTab] = useState<"permissions" | "audit">(isOwner ? "permissions" : "audit");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [replicas, setReplicas] = useState<number | null>(null);
  const [recipientInput, setRecipientInput] = useState("");
  const [expiryHours, setExpiryHours] = useState<string>("0");
  const [logDownload, setLogDownload] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [g, a, r] = await Promise.all([
      isOwner ? listGrants(ctx, doc.id) : Promise.resolve([]),
      auditTrail(ctx, doc.id),
      replicaCount(doc.cid),
    ]);
    setGrants(g);
    setAudit(a);
    setReplicas(r);
  }, [ctx, doc.id, doc.cid, isOwner]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  async function run(label: string, fn: () => Promise<void>, doneMessage?: string) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (doneMessage) setNotice(doneMessage);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function handleDownload() {
    await run("Preparing download", async () => {
      const { data, meta } = await download(ctx, doc.id, setBusy, logDownload);
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: meta.type || "application/octet-stream" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = meta.name;
      a.click();
      URL.revokeObjectURL(url);
      if (logDownload) await load();
    }, "Decrypted and verified SHA-256 hash");
  }

  async function handleShare(e: React.FormEvent) {
    e.preventDefault();
    const raw = recipientInput
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (raw.length === 0) {
      setError("Enter at least one wallet address");
      return;
    }
    const recipients: Address[] = [];
    for (const addr of raw) {
      if (!isAddress(addr)) {
        setError(`Invalid address: ${addr}`);
        return;
      }
      recipients.push(getAddress(addr));
    }
    const hours = Number(expiryHours);
    const expiresAt = hours > 0 ? BigInt(Math.floor(Date.now() / 1000) + Math.round(hours * 3600)) : 0n;

    await run("Sharing document", async () => {
      await share(ctx, doc.id, recipients, expiresAt, setBusy);
      setRecipientInput("");
      await load();
    }, `Granted access to ${recipients.length} recipient${recipients.length === 1 ? "" : "s"}`);
  }

  async function handleRevoke(who: Address) {
    await run(`Revoking ${shortAddr(who)}`, async () => {
      await revoke(ctx, doc.id, who);
      await load();
    }, `Revoked access for ${shortAddr(who)}`);
  }

  async function handleRotate() {
    await run("Rotating document key", async () => {
      await rotateKey(ctx, doc.id, setBusy);
      await onChanged();
      await load();
    }, "Re-encrypted under a new key");
  }

  const explorerTx = chain.blockExplorers?.default?.url;
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const quickRecipients = LOCAL_ACCOUNTS.filter((a) => getAddress(a.account.address) !== ctx.account);

  return (
    <section className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-[var(--muted)] hover:text-[var(--ink)] underline underline-offset-4 cursor-pointer"
      >
        Back to documents
      </button>

      <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="text-xl font-semibold tracking-tight break-words">
              {doc.meta ? doc.meta.name : `Document #${doc.id.toString()}`}
            </h2>
            <p className="text-sm text-[var(--muted)]">
              {doc.meta ? `${formatBytes(doc.meta.size)} · ${doc.meta.type || "application/octet-stream"}` : "Encrypted metadata"}
              {" · "}Uploaded {formatTime(doc.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleDownload}
              className="px-4 py-2 text-sm font-medium rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              Download & Decrypt
            </button>
            {isOwner && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleRotate}
                title="Re-encrypt under a fresh symmetric key for forward secrecy"
                className="px-3 py-2 text-sm font-medium rounded-md border border-[var(--line)] hover:bg-[var(--bg)] disabled:opacity-50 cursor-pointer"
              >
                Rotate Key
              </button>
            )}
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] select-none cursor-pointer">
          <input
            type="checkbox"
            checked={logDownload}
            onChange={(e) => setLogDownload(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          Record download in on-chain audit log (requires a transaction)
        </label>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-4 border-t border-[var(--line)] text-xs">
          <div>
            <dt className="text-[var(--muted)]">Document ID / Owner</dt>
            <dd className="mono mt-0.5 break-all">
              #{doc.id.toString()} · {doc.owner}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--muted)]">IPFS Pinning</dt>
            <dd className="mt-0.5">
              {replicas === null
                ? "Checking…"
                : PINATA_JWT
                  ? replicas > 0
                    ? "Pinned on Pinata (IPFS)"
                    : "Not pinned on Pinata"
                  : `${replicas} / ${STORAGE_NODES.length} storage nodes pinned`}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--muted)]">Content ID (CID)</dt>
            <dd className="mono mt-0.5 break-all">
              {PINATA_JWT ? (
                <a
                  href={`${PINATA_GATEWAY}/ipfs/${doc.cid}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline text-[var(--accent)]"
                >
                  {doc.cid}
                </a>
              ) : (
                doc.cid
              )}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--muted)]">Plaintext SHA-256</dt>
            <dd className="mono mt-0.5 break-all">{doc.fileHash}</dd>
          </div>
        </dl>

        {busy && <p className="text-sm text-[var(--accent)]">{busy}…</p>}
        {notice && <p className="text-sm text-[var(--accent)]">{notice}</p>}
        {error && <p className="text-sm text-[var(--danger)] break-words">{error}</p>}
      </div>

      <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md">
        <div className="flex border-b border-[var(--line)] px-4">
          {isOwner && (
            <button
              type="button"
              onClick={() => setTab("permissions")}
              className={`px-3 py-3 text-sm font-medium border-b-2 -mb-px cursor-pointer ${
                tab === "permissions"
                  ? "border-[var(--accent)] text-[var(--ink)]"
                  : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              Permissions ({grants.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab("audit")}
            className={`px-3 py-3 text-sm font-medium border-b-2 -mb-px cursor-pointer ${
              tab === "audit"
                ? "border-[var(--accent)] text-[var(--ink)]"
                : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            Audit Trail ({audit.length})
          </button>
        </div>

        {tab === "permissions" && isOwner ? (
          <div className="p-6 space-y-6">
            <form onSubmit={handleShare} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label htmlFor="recipients" className="text-sm font-medium">
                  Grant read access
                </label>
                {quickRecipients.length > 0 && (
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span>Insert local account:</span>
                    {quickRecipients.map((a) => (
                      <button
                        key={a.label}
                        type="button"
                        onClick={() =>
                          setRecipientInput((prev) => (prev.trim() ? `${prev.trim()}\n${a.account.address}` : a.account.address))
                        }
                        className="underline hover:text-[var(--ink)] cursor-pointer"
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <textarea
                id="recipients"
                rows={2}
                value={recipientInput}
                onChange={(e) => setRecipientInput(e.target.value)}
                placeholder="0x… (separate multiple addresses with commas or new lines for batch sharing)"
                className="w-full mono text-xs rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 py-2 focus:outline-none focus:border-[var(--accent)]"
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs text-[var(--muted)] flex items-center gap-2">
                  Expires
                  <select
                    value={expiryHours}
                    onChange={(e) => setExpiryHours(e.target.value)}
                    className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-sm text-[var(--ink)]"
                  >
                    <option value="0">Never</option>
                    <option value="1">In 1 hour</option>
                    <option value="24">In 24 hours</option>
                    <option value="168">In 7 days</option>
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="px-4 py-1.5 text-sm font-medium rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  Share via PRE
                </button>
              </div>
              <p className="text-xs text-[var(--muted)]">
                Recipients must sign in to dVault once first so their encryption public key is on-chain.
              </p>
            </form>

            <div className="border-t border-[var(--line)] pt-5">
              <h3 className="text-sm font-medium mb-3">Authorized recipients</h3>
              {grants.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Only you have access to this document.</p>
              ) : (
                <ul className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-md">
                  {grants.map((g) => {
                    const expired = g.expiresAt !== NO_EXPIRY && g.expiresAt <= nowSec;
                    return (
                      <li key={g.address} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                        <div className="min-w-0">
                          <div className="mono text-xs break-all">{g.address}</div>
                          <div className="text-xs text-[var(--muted)] mt-0.5">
                            {g.expiresAt === NO_EXPIRY
                              ? "No expiration"
                              : expired
                                ? `Expired ${formatTime(g.expiresAt)}`
                                : `Expires ${formatTime(g.expiresAt)}`}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleRevoke(g.address)}
                          className="px-3 py-1 text-xs font-medium rounded-md border border-[var(--danger)] text-[var(--danger)] hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                        >
                          Revoke
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 overflow-x-auto">
            {audit.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No audit events found.</p>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                    <th className="py-2 pr-4 font-medium">Event</th>
                    <th className="py-2 pr-4 font-medium">Actor</th>
                    <th className="py-2 pr-4 font-medium">Subject</th>
                    <th className="py-2 pr-4 font-medium">Time</th>
                    <th className="py-2 font-medium">Transaction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {audit.map((row, i) => (
                    <tr key={`${row.txHash}-${i}`}>
                      <td className="py-2.5 pr-4 font-medium text-[var(--ink)]">{row.action}</td>
                      <td className="py-2.5 pr-4 mono" title={row.actor}>
                        {shortAddr(row.actor)}
                      </td>
                      <td className="py-2.5 pr-4 mono" title={row.subject}>
                        {row.subject === zeroAddress ? "—" : shortAddr(row.subject)}
                      </td>
                      <td className="py-2.5 pr-4 text-[var(--muted)]">{formatTime(row.timestamp)}</td>
                      <td className="py-2.5 mono">
                        {explorerTx ? (
                          <a
                            href={`${explorerTx}/tx/${row.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="underline text-[var(--accent)]"
                          >
                            {shortAddr(row.txHash)}
                          </a>
                        ) : (
                          <span title={row.txHash}>{shortAddr(row.txHash)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
