# LoadEstimator + Partition Demo

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![Vitest](https://img.shields.io/badge/Tests-18%20passing-6E9F18?logo=vitest&logoColor=white)

A lightweight portfolio project demonstrating core distributed systems concepts—**queueing theory for capacity estimation** and **CAP theorem tradeoffs in a partitioned KV store**.

No Docker, no cloud infrastructure, no external databases—everything runs locally on `localhost`.

## What's Inside

| Tool | Purpose |
| :--- | :--- |
| **`loadest`** | CLI that applies **M/M/1 queueing theory** to estimate latency percentiles, utilization, and headroom at a given RPS for back-of-the-envelope capacity planning. |
| **`kvnode` + `kvdemo`** | A two-node in-memory **Key-Value store** where you can simulate network partitions and toggle between **CP mode** (consistency over availability) and **AP mode** (availability over consistency). |

---

## Table of Contents

- [Getting Started](#getting-started)
- [1. LoadEstimator (`loadest`)](#1-loadestimator-loadest)
  - [Single Estimate](#single-estimate)
  - [Load Sweep](#load-sweep)
  - [Explain Formulas](#explain-formulas)
  - [CLI Flags](#cli-flags)
  - [M/M/1 Quick Reference](#mm1-quick-reference)
- [2. Partition Demo (`kvnode` + `kvdemo`)](#2-partition-demo-kvnode--kvdemo)
  - [Architecture](#architecture)
  - [Starting the Nodes](#starting-the-nodes)
  - [`kvdemo` Commands](#kvdemo-commands)
  - [Scripted Demo: CP Mode](#scripted-demo-cp-mode)
  - [Scripted Demo: AP Mode](#scripted-demo-ap-mode)
  - [CP vs AP Comparison](#cp-vs-ap-comparison)
- [Project Structure](#project-structure)
- [Tech Stack](#tech-stack)

---

## Getting Started

**Prerequisites:** Node.js `20+`

```bash
git clone git@github.com:NamanBharsakale/LoadEstimator.git
cd LoadEstimator
npm install
npm test        # Runs 18 unit & integration tests (all passing)