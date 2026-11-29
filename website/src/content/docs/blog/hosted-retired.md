---
title: The hosted service is retired
date: 2026-11-29
authors: team
tags:
  - announcements
excerpt: We retired the agenticml-lite hosted service on December 8, 2026. Local tracking and self-hosted servers are unchanged.
---

## What changed

We retired the hosted service at app.agenticml.xyz on December 8, 2026. All
workspaces, runs and accounts on it are deleted by December 15, 2026, and we
keep no copy.

## Why

Few people used it, and running a service costs real money every month,
whatever the load. We would rather put that effort into the software you can
run yourself.

## What does not change

Local tracking works as before, and so does the self-hosted server. The server
code is the same open-source code the hosted service ran. Nothing in the
`agenticml-lite` package changed, so there is no new release.

Sync copies runs to a server and does not move them. Your runs are still in
`~/.agenticml` on the machines you trained on.

## What to use instead

- [Quickstart](/getting-started/quickstart/): track runs on your own machine.
- [Self-hosted server](/server/): a shared dashboard and sync on your own
  hardware or inside your network.
- [Deploy on AWS](/server/deploy-on-aws/): one stack that runs the server in
  your AWS account.

The [retirement page](/hosted/) has the details. Questions go to
[contact@agenticml.xyz](mailto:contact@agenticml.xyz).
