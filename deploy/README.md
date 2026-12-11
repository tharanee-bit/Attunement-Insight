# VPS Deployment

This project deploys only to the VPS using the Docker Compose stack in
[`deploy/production`](production/).

Example production routes (replace `example.com` with your own domain before deploying):

- Client UI: `https://app.example.com`
- Admin UI: `https://admin.example.com`

Public TLS, redirects, ACME, and hostname routing are owned by the VPS
edge-router stack in `/opt/edge-router`. The Attunement app stack stays behind
that router: its nginx container serves internal HTTP on the shared Docker
network, and the FastAPI backend remains private on the Compose network.

Use [`deploy/production/README.md`](production/README.md) for setup,
deployment, renewal, and verification.
