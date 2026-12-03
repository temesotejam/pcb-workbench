# Hosted review service — deployment candidate

This packages the independent browser editor and its existing Python/Bun/Node/KiCad
review backend in one Linux container. A Caddy TLS proxy shares its network
namespace, so the Python listener stays on 127.0.0.1:8765; only ports 80/443
are published. No EasyEDA installation or local Bridge is needed by the browser.

## Prerequisites (operator supplied)

- A Linux host with Docker Engine + Compose v2, sufficient RAM/disk for KiCad
  and circuit-engine dependencies, a domain with DNS pointing to the host,
  and inbound TCP 80/443 available. No host, account, DNS or certificates
  have been provisioned by this repository.
- Outbound access to package registries, the KiCad 10 Ubuntu PPA, the
  public EasyEDA footprint retrieval service and certificate authorities.
  Failed exact footprint retrieval must not be replaced with invented data.
- Use a clean checkout of a reviewed commit. Do not put private designs
  into the repository/build context; this image contains generic fixtures.
- A unique 32–256 character printable non-space ASCII password.
  Store it as a secret, never in Git. This service is single-user,
  not a public anonymous or multi-tenant sandbox.

From the checked-out repository, set PCBWB_DOMAIN to the DNS hostname
(without scheme/path) and export PCBWB_HOSTED_PASSWORD securely in your
shell. Then:

```sh
docker compose config --quiet
docker compose up -d --build --wait --wait-timeout 120
docker compose ps
```

Open https://YOUR-DOMAIN/editor.html and authenticate as **pcbwb**.
Caddy obtains a trusted certificate if the DNS and network prerequisites
are met. There is no HTTP fallback for external API access. Do not expose
the backend directly or route around its authentication and origin checks.

To stop, use `docker compose down`. To update or recreate, stop both services
and start both again because they share a network namespace. Do not remove
the TLS volumes routinely.

## Runtime and verification

The application runs as UID 10001 with read-only filesystem, bounded /tmp,
no Linux capabilities and no privilege escalation. Compose sets 4 GiB RAM,
2 CPUs, and 256 PIDs for the backend (initial test limits, not capacity
guarantees). The existing server allows one job at a time and rejects
oversized input, wrong Host/Origin, invalid Basic credentials and stale or
invalid results. The backend health check authenticates to all three capability endpoints and checks the editor file; the TLS proxy starts only after the backend is healthy. This checks readiness, not the actual KiCad engine or public TLS certificate. Inspect `docker compose ps` and `docker compose logs` for problems; an unhealthy status alone does not restart a container. The TLS proxy is separately configured; add appropriate
edge rate limiting and network restrictions for an internet-facing host.
Do not treat containers alone as a security audit.

The hosted-container workflow builds the candidate, validates Compose and
Caddy configuration, and uses real KiCad in the constrained container for
both a plain resistor board and a two-via board, checking authenticated
DRC, eight Gerber layers, ZIP/source hashes and drill parity. The new CI candidate also starts the actual Compose stack and uses Caddy's internal CA (CI only) to repeat both fixtures over verified HTTPS, checks HTTP redirect and HSTS, authentication and Origin rejection. The public configuration still uses the normal trusted public issuer. This does not test public DNS, public certificate issuance or production deployment.

All existing production gates remain in force. Reference plots are
review-only, do not include ERC or assembly qualification, and are not
order-ready. The qualified manufacturing endpoint remains separate and
limited to supported parts and board geometries. No actual order/payment.
