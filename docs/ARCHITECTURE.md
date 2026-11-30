# NovaBank Architecture

```mermaid
flowchart TB
    subgraph Clients
        Web["Customer Web (Next.js App Router)"]
        Mobile["Mobile App (Expo Router)"]
        Admin["Admin Back-Office (Next.js /admin, Role-Gated)"]
    end

    Web -->|"HTTPS + JWT (+ MFA Step-Up)"| API
    Mobile -->|"HTTPS + JWT (+ MFA Step-Up)"| API
    Admin -->|"HTTPS + JWT (+ Role Guard)"| API

    subgraph API["NestJS API (Modular Monolith)"]
        Auth["Auth / MFA"]
        Accounts["Accounts + KYC"]
        Payments["Payments Engine"]
        Cards["Cards & Payees"]
        Risk["Risk Engine"]
        Notifications["Notifications & Insights"]
        Statements["Statements"]
        AdminMod["Admin & Audit"]
    end

    API -->|"Interactive Tx + Ordered FOR UPDATE Locks"| PG[("PostgreSQL: Ledger, Accounts, Audit, Outbox")]
    API -->|"Rate Limits, Sessions, Velocity Counters"| Redis[("Redis")]
    API -->|"Enqueues Jobs"| Workers

    subgraph Workers["BullMQ Workers"]
        OutboxRelay["Outbox Relay"]
        Scheduled["Scheduled Payments"]
        PDFGen["PDF Statements"]
        NotifyWorker["Notifications & Reconciliation"]
    end

    Workers --> PG
    Workers --> Redis
```
