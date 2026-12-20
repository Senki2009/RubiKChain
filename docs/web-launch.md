# Website and .tech launch plan

Status: **planned**, reviewed 20 December 2026. The domain name and hosting have
not been selected in this document. A website launch does not launch mainnet.

## 1. Prepare a reviewable project

- Keep an English README with a Russian version, a short project brief,
  architecture, reproducible setup and dated evidence.
- Distribute the verified 2:36 [narrated demonstration](video-demo.md) as a
  standalone MP4 or publish it to the chosen hosting when authorized. An ignored
  local `target/` path is not a public download link.
- Add a concise GitHub About description and topics that describe implemented
  components. Add the website field after the HTTPS address works.
- Decide how reviewers will access the source. The repository is currently
  private; a domain does not grant repository access. Invite named reviewers or
  make a separate, deliberate visibility decision before submitting a link.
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

This is a deployment task still to implement and verify, not a ready-to-run
production configuration:

- Keep the node API on loopback. Expose the HTTPS website rather than the node's
  raw HTTP port.
- Use separate public-site configuration. Omit `RUBIK_MINING_CONTROL_TOKEN`,
  `RUBIK_CONTROL_ORIGIN` and `RUBIK_WALLET_ORIGIN`. Keep operator controls and
  signing/submission workflows in the local operator application.
- Verify that mining control, worker observations and transfer submission reject
  direct requests on the public instance, including requests that bypass its UI.
  Host/Origin checks alone are not public operator authentication.
- Configure process supervision, request limits, logs, health checks, backups
  and restart recovery. Measure memory/disk growth; historical state is not pruned.
- Test HTTPS, DNS, redirects, desktop/mobile views and an actual disconnected-node
  state. A stopped node must show unavailable data, not an automatic demo fallback.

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
