# Hybrid Realtime Architecture

A.ttunement I.nsight uses a hybrid architecture: WebRTC is the live media plane for voice coaching, while HTTP remains the control plane for application state.

## Transport Boundary

Use WebRTC for:

- Browser microphone input.
- Coach audio output.
- Realtime data-channel events.
- Live voice turn state such as listening, coach speaking, and reconnectable errors.

Use HTTP for:

- Authentication.
- Scenario and prebrief loading.
- Realtime client-secret creation.
- Text chat fallback.
- Reflection guide scoring.
- Summaries, progress, and admin workflows.
- Local/session persistence coordination.

## Voice Session Flow

1. The client chooses a scenario and starts the conversation view.
2. The browser creates a local `connection_attempt_id`.
3. The browser requests `/realtime/coach-session` over HTTP with recent transcript history.
4. The backend resolves the authorized scenario, builds coach instructions, and creates a short-lived OpenAI Realtime client secret.
5. The browser opens a direct WebRTC call to OpenAI with the returned secret.
6. Realtime data-channel events update transcript, voice state, reflection guide progress, and recovery UI.
7. Text mode remains available before, during, and after voice mode.

## Current Recovery Contract

The client treats these as reconnectable conditions:

- SDP/call establishment failure.
- OpenAI Realtime event errors.
- Data-channel errors.
- Peer connection failed, disconnected, or closed.
- Expired Realtime client secret before call start.
- Microphone permission denial, once the user changes browser permissions.

The client keeps transcript history in browser session state so a later text or voice turn can preserve continuity.

## Deferred Infrastructure

Do not add a custom media relay, SFU, call recording pipeline, or provider abstraction until the product requires one of these capabilities:

- Multiparty sessions.
- Human coach handoff.
- Required call recording or compliance routing.
- Self-hosted media infrastructure.
- A second realtime media provider.

Until then, the backend should stay focused on control-plane duties and let OpenAI Realtime handle the media path.
