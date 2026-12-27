# Website and .tech launch plan

The [public website](https://rubikchain.tech) now reads a single isolated
Rust test node. The initial fixture deployment was replaced on 27 December
2026. Explorer, wallet and mining use live reads. The node runs the RubikCoin
test policy with a public fixture miner, no initial allocation and no P2P
listener. Its API binds loopback. Visitors can inspect test blocks without
submitting transfers or controlling mining. This is an educational demonstration
with no monetary value or independent peer consensus.

The Linux development build comes from revision `722263e`. The node runs with
a 384 MiB memory cap, a 20% CPU quota and a 1 GiB single-file limit. Each
30-second tick attempts up to 1,024 hashes. Monitor storage and memory before
these limits are reached. History is not pruned. See the
[publication review](publication-review.md).

The Ubuntu deployment runs as the dedicated `rubikchain` system user under
`rubikchain-web.service`, listening on `127.0.0.1:3002` behind Nginx. HTTP redirects
to HTTPS; the certificate has scheduled renewal and an Nginx reload hook. The
existing unrelated website remains a separate application and virtual host.
The service has restart supervision and a 512 MiB memory limit. Nginx applies
request, connection, timeout and body-size limits to this virtual host.

Production build and all six `test:public` startup cases passed on the host.
Domain checks returned 200 for the landing page, explorer, wallet and mining;
operator reads and mining/transfer writes returned 403. These checks are not a
complete host security audit. Remaining operations work includes off-server
backups, external alerting, host security updates with a planned maintenance
window, and replacing shared password access with managed SSH keys. Registrar
contact privacy must be reviewed separately; site deployment does not hide it.

## 1. Prepare a reviewable project

- Keep an English README with a Russian version, a short project brief,
  architecture, reproducible setup and dated evidence.
- Distribute the verified 2:36 [narrated demonstration](video-demo.md) as a
  standalone MP4 or publish it to the chosen hosting when authorized. An ignored
  local `target/` path is not a public download link.
- Keep the GitHub About description, topics and HTTPS address current.
- The [source repository](https://github.com/Senki2009/RubiKChain) is public.
  Reviewers can inspect the code and CI results without an invitation.
- Explain the applicant's contribution in their own words, following the
  application requirements; see [project brief](project-brief.md).

## 2. Publish the project website

Start with one origin and the existing routes: `/` for the project and
`/explorer` for RubikScan. Separate subdomains are optional later. Register the
chosen .tech name, choose hosting, and obtain its actual DNS targets before
creating A/AAAA or CNAME records. Do not guess IP addresses or copy local ports
into DNS. Enable HTTPS and choose one canonical hostname, redirecting its alias.

The existing website uses server-side Next.js routes. A live explorer therefore
needs a server runtime with access to the node. The node HTTP API currently binds
loopback: the simplest compatible live topology puts Next.js and the node on the
same server, behind an HTTPS reverse proxy. A separately hosted frontend would
need a deliberately designed private connection; changing the URL alone is not
enough. Hosting costs and capacity should be chosen after measuring the intended
demonstration workload.

If no continuously running node is available, publish the project description,
video and a clearly labeled demo. Do not present fixture data as a live network.

## 3. Make the first public instance read-only

The application now defaults to public/read-only mode. Only the exact server
setting `RUBIK_SITE_MODE=local` permits operator routes, and their existing token
and origin checks still apply. Missing, empty or misspelled modes deny authority.
Public mode denies mining-control reads/writes, worker observations, and all
transfer prepare/inspect/submit requests before body parsing or upstream I/O.
It also omits the configured miner address from page props, hides operator controls
and defaults the wallet to English. Public addresses and chain history are still
intentionally readable; this is not an anonymity mechanism.

From `explorer/`, in a separate deployment checkout:

```powershell
npm ci
Copy-Item .env.example .env.local
# Set RUBIK_NODE_URL to the dedicated test node on this server.
# Keep RUBIK_SITE_MODE=public and all three data modes live.
npm run build
npm run test:public
npm run start:public
```

`start:public` pins public mode even if the parent environment says `local`, clears
operator settings, and binds `127.0.0.1:3000` (or `PORT`). Put the HTTPS reverse
proxy on the same host. Do not expose a development server, your workstation,
operator process, or raw node port. Do not copy a local wallet, node database or
operator `.env.local` into the deployment. Start a dedicated test database.

If using synthetic fixtures instead, explicitly set all three data modes to
`demo`; the screens label them as synthetic. Live mode has no demo fallback.

Remaining deployment verification:

- Keep the node API on loopback. Expose the HTTPS website rather than the node's
  raw HTTP port.
- Use separate public-site configuration. Omit `RUBIK_MINING_CONTROL_TOKEN`,
  `RUBIK_CONTROL_ORIGIN` and `RUBIK_WALLET_ORIGIN`. Keep operator controls and
  signing/submission workflows in the local operator application.
- Repeat `npm run test:public` and verify the same rejections through the actual
  proxy/domain. The production HTTP regression test uses a synthetic upstream,
  forged matching Host/Origin, stale operator settings, and six startup cases.
  Host/Origin checks alone are not public operator authentication. Never set
  `RUBIK_SITE_MODE=local` on an Internet-facing instance.
- Configure process supervision, request limits, logs, health checks, backups
  and restart recovery. Measure memory/disk growth; historical state is not pruned.
- Test HTTPS, DNS, redirects, desktop/mobile views and an actual disconnected-node
  state. A stopped node must show unavailable data, not an automatic demo fallback.

The app sends no-referrer, nosniff, frame-denial, camera/microphone/geolocation
restrictions, and a limited CSP for frames, objects, base URLs and forms. This is
not a strict script CSP. Configure HTTPS/HSTS at the proxy, request/concurrency
limits and monitoring before opening access. Read-only endpoints can still be
abused for load; their existence does not establish public-network readiness.

The implementation constraints are documented in the [website README](../explorer/README.md),
[node API](api.md), and [testnet operations](testnet-operations.md).

## 4. Package the application demonstration

Provide a working website link, source access, the short video and a one-page
brief. Pin a tested revision and record the commands and environment used for
the demonstration. Rehearse a local fallback so hosting availability is not a
prerequisite for showing the project.

## 5. Continue network engineering separately

Bound historical-state memory, run longer endurance tests, verify recovery on
separate machines and review public-network operation before inviting independent
node operators. Mining pools, payout services and a mainnet genesis remain later
work; they are not prerequisites for a useful project website.
