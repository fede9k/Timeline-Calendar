# Hardened Gitea Actions Runner (`act_runner`) Setup (Self-Hosted Gitea)

Use this configuration on your Gitea host if an `ubuntu-latest` Docker runner is not yet registered for `Timeline-Calendar`.

## Security & Resource Hardening Included
- **Zero Docker-in-Docker Privilege Escalation in Job Steps**: `config.yaml` enforces `privileged: false` and `valid_volumes: []`, preventing workflow steps from mounting `/var/run/docker.sock` or host filesystems inside CI containers.
- **NAS CPU/RAM Protection**: Each CI job container is capped at `2 CPUs` and `3 GiB RAM` (`--memory=3g --cpus=2`), preventing Go/TypeScript compilation spikes from starving NAS storage/media services.
- **Real PostgreSQL 17 RLS Verification**: Supports ephemeral `postgres:17-alpine` service containers over an isolated Docker bridge network.

## 3-Step Provisioning (Self-Hosted Gitea)
1. Copy `infra/gitea-runner/` to a persistent directory on your NAS (e.g. `/mnt/pool/appdata/gitea-runner/`).
2. In Gitea Web UI (`<owner>/Timeline-Calendar -> Settings -> Actions -> Runners`), click **Create new Runner** and copy the registration token.
3. Launch the runner:
   ```bash
   GITEA_INSTANCE_URL="https://<YOUR_GITEA_HOST>:<GITEA_WEB_PORT>" \
   GITEA_RUNNER_REGISTRATION_TOKEN="<YOUR_TOKEN>" \
   docker compose -f docker-compose.runner.yml up -d
   ```
   *(If your Gitea host uses a local self-signed CA certificate on its HTTPS web port, mount your root CA certificate into `/etc/ssl/certs/` inside `docker-compose.runner.yml` rather than enabling `insecure: true` in production).*
