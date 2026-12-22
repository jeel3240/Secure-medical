# Secure Medical — Lead Qualification & Call Center

A web app for a call center: it takes in leads from EZ Texting, texts them a short
qualification flow, scores them into a priority queue, lets agents call them from
the browser, and calls those who never reply - every such call is Seri's, the AI
agent. It also calls uploaded lists of the client's past customers, and makes a
lead of anyone we do not know who rings our number - a pay-per-call caller among
them - ringing every agent who is free.

Every doc is in [`docs/`](docs/):

- [The index: every doc, its type, what it owns](docs/README.md)
- [A lead's whole life on one page - start here](docs/LEAD-FLOW.md)
- [The architecture: the parts, how they connect, and why](docs/ARCHITECTURE.md)
- [Running it locally](docs/RUNNING.md) · [Testing it](docs/TESTING.md)
- [How the docs are written, and how a phase is planned](docs/DOCS.md)

Working in the repo - for a person or Claude - starts with [`CLAUDE.md`](CLAUDE.md).

## History

- 2026-12-17 · Every automated call is Seri's since B54 - the script's mention gone; the call lists named · audit
- 2026-11-27 · One screen pointing into `docs/`: it repeated the index and said the architecture and the plan were in `CLAUDE.md` · D07
