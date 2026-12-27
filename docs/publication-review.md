# Website and source publication review

## Rust dependency follow-up

With RustSec database revision `3efcfee55d810116c8a14adfd04077b56cf006b0`,
the lockfile at `bac7f5c` matched 23 advisories. Updating serde_json to
1.0.157, snow to 0.9.7 and url to 2.5.9 (including form_urlencoded 1.2.3)
removed five matches. The remaining 18 version matches require separate review.

- 16 concern hickory-proto 0.25.2, pulled in by libp2p-mdns. Keep mDNS
  disabled unless needed. One additional match concerns hickory-resolver
  in the lockfile, absent from the checked Windows normal dependency tree.
- [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html)
  concerns the AVX-512 backend. The locked curve25519-dalek 4.1.3 requires
  nightly for that backend. The tested build uses stable Rust.

The audit still exits nonzero. No advisories are suppressed. The unmaintained
paste crate is a separate warning. The [hosted test node](web-launch.md)
uses stable Rust, with P2P and mDNS disabled and a loopback-only HTTP API.

## Pre-publication recheck

At `290829a`, the remote advertised only main and no tags. The local history
check covered 63 commits and 744 file versions. The same known-pattern checks
found only test URLs and recording filenames. No personal commit email was
detected. Six PNG versions contained only image chunks. The English wallet
screenshot was JPEG with no EXIF, XMP or IPTC detected.

The deployed demo returned HTTPS 200 on all four main pages and 403 with
no-store for mining control and worker reads and a wallet transfer POST.
All six local public-mode cases passed. npm audit reported zero advisories.
The workflows now disable persistence of checkout credentials after fetching.

Review DNS contact information separately before sharing the project broadly.
Domain records can disclose contact details independently of Git visibility.
Review hosted Actions logs, artifacts and releases separately as well.

## Initial review

Reviewed 26 December 2026. Baseline: `e93cfc77702cdf936c18334141e5f285e69aa8f5`.
This is a focused engineering review, not an independent audit or a guarantee
that the repository contains no sensitive information. Repository visibility,
hosting, domain/DNS and account permissions were not changed.

## Source and history

A local known-pattern scan inspected 736 reachable blobs (9,428,382 bytes) across
61 commits in locally available Git refs. It found no recognized GitHub, OpenAI,
AWS, Google or Slack credential formats, or PEM private-key blocks. Reviewed URL
matches were deliberate rejection-test credentials; email matches were video
filenames. Author and committer identities used `Senki2009` and GitHub noreply
addresses, not personal email. No tracked private environment files, wallet key
files, databases or logs were found. Public test signing fixtures are intentionally
included and must never receive real-value funds.

This does not cover unreachable Git objects, server-only refs, GitHub Actions
logs/artifacts, releases, account settings, arbitrary credential formats, or all
binary/media metadata. A repository deletion or `.gitignore` change does not
remove an earlier commit. If a real credential is ever found, revoke/rotate it
first and plan history cleanup separately; rewriting history was not performed.

Local `.env` variants, logs, key containers and `.impeccable/` are now ignored.
Ignored files still exist locally and can be uploaded manually or via `git add -f`.
The GitHub handle/profile, chosen author name, public addresses, chain activity
and a few historical workstation paths remain identifiable information. Review
your GitHub profile separately if you do not want its displayed name/photo public.
Historical workstation paths are not authentication credentials.

## Website boundary

The baseline operator routes assume a loopback-only application. Their Host and
Origin checks are browser protections, not authentication for Internet clients.
The new default public mode therefore refuses those routes independently of any
inherited token or origin settings. The existing local launchers explicitly opt
into local mode and continue to bind loopback. Configured miner addresses are not
prefilled on public pages. Node read responses select schema fields and do not
forward node listening addresses, peer identity or raw exception details.

No confirmed source vulnerability was retained under the existing documented
local-only deployment assumptions. Exposing that operator configuration publicly
would violate those assumptions. The review did not audit Rust consensus, P2P
resilience or wallet cryptography. An additional independent reviewer returned
preliminary observations but did not complete; the parent completed this focused
review. No discovered credential was used to contact any service.

## Dependency and functional checks

`npm audit` initially reported three moderate package entries caused by one
transitive issue, [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6),
through Next.js → sharp → semver. The compatible lockfile update changes semver
7.8.5 to 7.8.6. No route accepting attacker-controlled version ranges was identified;
the dependency was updated without claiming demonstrated remote exploitation.
The repeated npm audit reported zero known vulnerabilities on the check date.
This is an npm advisory check, not a Rust dependency audit or a deployed-host scan.

Passed locally:

- `npm test`: 33 tests.
- `npm run typecheck` and `npm run build`.
- `npm run test:public`: production HTTP checks for unset, empty, invalid, public,
  local and forced-public launcher cases; matching forged Host/Origin cannot enable
  public writes. Denied requests do not reach the synthetic upstream. Public reads
  and live-mode unavailable responses retain correct semantics.
- `npm run test:coin -- --skip-build`: existing Rust binary, local CPU mining,
  maturity, signed test transfer, duplicate handling, history and database restart.
- Browser regression: nine scenarios passed in the full run. One stale assertion
  expected removed worker-hashrate copy; the test now explicitly supplies an
  unavailable-worker fixture and checks the current status text. Its focused
  rerun passed. The owned Windows development server needed explicit cleanup
  after the browser assertions finished.

Before changing visibility, inspect the current staged changes and any newly
added media; before deployment, complete the [hosting checks](web-launch.md).
Never deploy personal wallet keys or publish operator tokens. Visitors requesting
an address disclose it to the website/node operator and potentially hosting logs;
read-only access does not make those requests private.
