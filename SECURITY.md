# Security policy

callsim is a local development and testing tool. It is not designed to be exposed to untrusted networks.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Include what you found, how to reproduce it, and the version or commit.

## Scope

In scope: the control API and dashboard (origin and host checks), the proxy mode and its local certificate authority, request parsing, and anything that could make callsim contact hosts or read files you did not intend.

Out of scope: exposing callsim to an untrusted network on purpose, and the behaviour of a real provider.
