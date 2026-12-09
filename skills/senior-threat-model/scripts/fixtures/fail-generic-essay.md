# Threat model — prose-only fixture

<!-- Failing fixture: a well-written narrative with every required heading and no tables.
     Expected: exit 1 with missing-table failures for every structured section. This is
     the shape 1.0.0 accepted; the gate refuses it. -->

## 1. Model control

The system is a checkout service. It processes payments over HTTPS and stores orders in
MySQL. The design was reviewed in December 2026 and the team accepts the usual risk.

## 2. Ownership

The checkout team owns this service and the platform team owns the deployment pipeline.

## 3. Scope

The scope covers `index.js`, the checkout endpoints, the payment gateway integration and the
deploy pipeline. Out of scope are the gateway's own infrastructure and the hosting provider.

## 4. Assumptions

We assume TLS terminates at the load balancer and that the gateway signs webhooks. Both are
believed to be configured by the platform team and were not verified from this repository.

## 5. Diagram

A data-flow diagram was drawn in the design review. It shows the browser, the checkout app,
the payment gateway and the database, with trust boundaries between each of them.

## 6. Assets

The valuable assets are cardholder data, the gateway API credential, order records and the
production deployment credential. All are important, especially the card data.

## 7. Trust boundaries

There are trust boundaries between the browser and the application, the application and the
gateway, and the CI pipeline and production. Each one matters for the threat analysis.

## 8. Entry points

The entry points are the checkout endpoint, the webhook endpoint and the deploy workflow.
Each has authentication and input validation appropriate to its role in the design.

## 9. Threats

The team reviewed the STRIDE categories and identified spoofing, tampering, information
disclosure and elevation of privilege as the relevant risks. Likelihood and impact were
discussed and the highest risks are the webhook callback and the deploy token.

## 10. Controls

Each identified threat will be mitigated. Signature verification will be added, the price
will be recalculated on the server, logs will be redacted, and the deploy role will be
restricted. Owners were named in the meeting.

## 11. Residual risk

The remaining risk is acceptable. The team will review the model next year.

## 12. Re-model triggers

- A new payment method is added.
- A new deploy pipeline is introduced.
