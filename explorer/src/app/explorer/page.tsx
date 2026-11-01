import type { Metadata } from "next";
import { parseStatus, parsePage, parseBlock, parseAccount, parseTransaction, request, isHash, isHeight } from "@/lib/node-api";
import type { Block, Account, Transaction, Result } from "@/lib/node-api";
import "./explorer.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Explorer — RubiKChain" };
const source = "https://github.com/Senki2009/RubiKChain";
function link(kind: string, value: string) { return `/explorer?kind=${kind}&q=${encodeURIComponent(value)}`; }
function short(hash: string) { return `${hash.slice(0,12)}…${hash.slice(-8)}`; }
function HashLink({kind,value}:{kind:string;value:string}) { return <a className="hash-link" title={value} href={link(kind,value)}>{short(value)}</a>; }
function Fields({rows}:{rows:[string,React.ReactNode][]}) { return <dl className="record-fields">{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>; }
function Detail({kind,result}:{kind:string;result:Result<Block|Account|Transaction>}) {
  if(!result.ok) return <section className="read-message" aria-labelledby="result-title"><h2 id="result-title">{result.kind==="missing"?"Record not found":"Record unavailable"}</h2><p>{result.message}</p></section>;
  const data=result.data;
  return <section className="record" aria-labelledby="result-title"><h2 id="result-title">{kind==="block"?"Block":kind==="account"?"Account":"Transaction"}</h2>
    {"transactions" in data ? <>
      <p>{data.canonical?"In the canonical chain.":"Side branch — not in the canonical chain."}</p>
      <Fields rows={[["Height",data.height],["Block hash",data.id],["Parent",<HashLink key="p" kind="block" value={data.parent}/>],["Miner",<HashLink key="m" kind="account" value={data.miner}/>],["Nonce",data.nonce],["State root",data.state_root],["Target",data.target]]}/>
      <h3>Transactions · {data.transaction_count}</h3>
      {data.transactions.length ? <ul className="transfer-list">{data.transactions.map(tx=><li key={tx.id}><HashLink kind="transaction" value={tx.id}/><span>{tx.amount} units · fee {tx.fee}</span></li>)}</ul>:<p>No transactions in this block.</p>}
    </>:"balance" in data ? <>
      <p>{data.exists?"Confirmed account state.":"This address has no confirmed account state on this node."}</p>
      <Fields rows={[["Address",data.address],["Balance (base units)",data.balance],["Next nonce",data.nonce]]}/>
    </>:<>
      <p>{data.status==="pending"?"Pending — not yet included in the canonical chain.":`${data.confirmations} confirmations. Proof-of-Work confirmations are not finality.`}</p>
      <Fields rows={[["Transaction hash",data.transaction.id],["Sender",<HashLink key="s" kind="account" value={data.transaction.sender}/>],["Recipient",<HashLink key="r" kind="account" value={data.transaction.recipient}/>],["Amount (base units)",data.transaction.amount],["Fee (base units)",data.transaction.fee],["Nonce",data.transaction.nonce],...(data.block ? [["Block",<HashLink key="b" kind="block" value={data.block}/>] as [string,React.ReactNode]]:[])]}/>
    </>}
    <p className="observation">Read at height {data.tip_height}. Tip <span>{short(data.tip)}</span>. Reload to check the current chain.</p>
  </section>;
}
export default async function Explorer({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const kind=typeof params.kind==="string" ? params.kind : "block";
  const query=typeof params.q==="string" ? params.q.trim() : "";
  const before=typeof params.before==="string" ? params.before : undefined;
  const previousTip=typeof params.tip==="string" && isHash(params.tip) ? params.tip.toLowerCase() : undefined;
  const validKind=["block","transaction","account"].includes(kind);
  const invalidQuery=!!query && (!validKind || !(isHash(query) || (kind==="block" && isHeight(query))));
  const invalidPage=before!==undefined && (!isHeight(before) || before==="0");
  const detailTask:Promise<Result<Block|Account|Transaction>|null>=!query || invalidQuery ? Promise.resolve(null)
    :kind==="block"?request(`/v1/blocks/${query}`,parseBlock)
    :kind==="account"?request(`/v1/accounts/${query}`,parseAccount)
    :request(`/v1/transactions/${query}`,parseTransaction);
  const [status,page,detail]=await Promise.all([
    request("/v1/status",parseStatus),
    request(`/v1/blocks?limit=10${before && !invalidPage?`&before=${before}`:""}`,parsePage),
    detailTask,
  ]);
  const moved=page.ok && ((previousTip && previousTip!==page.data.tip) || (status.ok && status.data.tip!==page.data.tip));
  return <><a className="skip-link" href="#explorer-main">Skip to content</a><div className="site-shell">
    <header className="site-header explorer-header"><a className="brand" href="/">RubikChain<span className="brand-period">.</span></a><nav aria-label="Main navigation"><a href="/">Overview</a><a href={`${source}/blob/main/docs/api.md`}>API docs</a></nav></header>
    <main id="explorer-main" className="explorer-main">
      <div className="explorer-title"><div><h1>Read the chain.</h1><p>Blocks, transfers and accounts observed by one local RubiKChain node.</p></div><a className="primary-action" href="/explorer">Refresh latest</a></div>
      <form action="/explorer" method="get" className="explorer-search" role="search">
        <div><label htmlFor="kind">Record type</label><select id="kind" name="kind" defaultValue={validKind?kind:"block"}><option value="block">Block</option><option value="transaction">Transaction</option><option value="account">Account</option></select></div>
        <div className="query-field"><label htmlFor="query">Block height, hash or account address</label><input id="query" name="q" defaultValue={query.slice(0,64)} placeholder="Height or 64-character hexadecimal value" maxLength={64} required autoComplete="off" spellCheck={false}/></div>
        <button className="primary-action" type="submit">Find record</button>
      </form>
      {invalidQuery && <p role="alert" className="read-message">Choose a record type and enter a 64-character hexadecimal value. Blocks also accept an unsigned integer height.</p>}
      {invalidPage && <p role="alert" className="read-message">Invalid page cursor. Showing the latest blocks instead.</p>}
      {detail && <Detail kind={kind} result={detail}/>}
      <section className="node-status" aria-labelledby="node-title"><h2 id="node-title">Node observation</h2>
        {status.ok ? <><p className="connection-note">Connected at this read · Chain {status.data.chain_id} · fixed-difficulty SHA-256 PoW</p><Fields rows={[["Height",status.data.height],["Chainwork",status.data.chainwork],["Difficulty bits",status.data.difficulty_bits],["Pending transfers",status.data.pending],["Observed peers",status.data.peers],["Tip",<HashLink key="tip" kind="block" value={status.data.tip}/>]]}/></>
        :<div className="read-message"><h3>{status.kind==="offline"?"Node offline":"Node unavailable"}</h3><p>{status.message}</p><p>Run a local node with HTTP enabled. Then select <strong>Refresh latest</strong>.</p></div>}
      </section>
      <section aria-labelledby="blocks-title" className="block-history"><div className="section-heading"><h2 id="blocks-title">{before && !invalidPage?"Earlier blocks":"Latest blocks"}</h2><span>Canonical chain · newest first</span></div>
        {moved && <p className="read-message" role="status">The chain tip changed between reads. This can be a new block or a reorganization. Refresh latest before comparing records.</p>}
        {!page.ok ? <p className="read-message">{page.message}</p>:page.data.items.length===0 ? <p className="read-message">No blocks in this range. Genesis is metadata; the first mined block has height 1.</p>:<>
          <div className="block-table-wrap" tabIndex={0} role="region" aria-label="Canonical block table"><table className="block-table"><thead><tr><th scope="col">Height</th><th scope="col">Block hash</th><th scope="col">Transactions</th><th scope="col">Miner address</th></tr></thead><tbody>{page.data.items.map(block=><tr key={block.id}><td><a href={link("block",block.id)}>{block.height}</a></td><td><HashLink kind="block" value={block.id}/></td><td>{block.transaction_count}</td><td><HashLink kind="account" value={block.miner}/></td></tr>)}</tbody></table></div>
          <div className="history-footer"><p className="observation">Read at height {page.data.tip_height}. Values are exact base units.</p>{page.data.next_before && <a className="secondary-action" href={`/explorer?before=${page.data.next_before}&tip=${page.data.tip}`}>Earlier blocks</a>}</div>
        </>}
      </section>
      <p className="explorer-caution">Experimental local network. Data is read on request; it does not update automatically. Confirmations can change after a reorganization.</p>
    </main><footer className="site-footer explorer-footer"><a href={`${source}/blob/main/docs/protocol.md`}>Read the protocol</a><span>RubiKChain / Explorer</span></footer>
  </div></>;
}
