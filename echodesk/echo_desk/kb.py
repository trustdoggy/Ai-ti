"""Synthetic knowledge base for Lumina (a fictional team-workspace SaaS used in the demo).

These documents are uploaded to the Meko datapack knowledge base
(``knowledgebase_upload_document``) and searched with ``knowledgebase_search`` /
``context_search``. Each document intentionally contains an L1 diagnostic runbook
but NOT the verified L2 fix: first-time issues are escalated to a human (L2), and
the human's verified fix is what becomes a shared *learning* in Meko.
"""

from __future__ import annotations

KB_DOCS: dict[str, str] = {
    "kb_product_overview.md": """# Lumina Workspace — Support Handbook (Overview)

## About Lumina
Lumina is a team-workspace SaaS with tasks, docs, files and billing. Plans are Starter (free),
Team ($12 per seat / month) and Business ($24 per seat / month). Workspace roles are owner,
admin, member and guest. Support is split into L1 (AI + human agents with the knowledge base) and
L2 (specialists: Billing Ops, Security, Data Platform, Integrations).

## Channels and hours
Tickets arrive by email (support@lumina.app), in-app chat and phone callbacks. L1 targets a first
response within 2 business hours for Team and within 30 minutes for Business.

## How L1 works
1. Classify the ticket and identify the affected area (Billing, Payments, Auth, Data, Email, API, Mobile).
2. Search the shared context before diagnosing: past resolutions, promoted learnings and this
   knowledge base.
3. If a verified learning matches the issue, apply its approved fix and cite the learning ID.
4. If nothing matches, draft a proposed fix from the closest knowledge-base runbook and escalate to
   L2 with the repro details. Only an L2-confirmed fix may be stored as a learning.

## Escalation policy
Escalate when there is no verified match, when the issue touches money above $100, or when a fix
requires a console action the L1 agent cannot perform. L2 approvals are recorded with the reviewer
name and become durable learnings for every agent. Never store unverified guesses as fact.

## Data handling
Never paste card numbers, passwords or one-time codes into a ticket. Synthetic data is used in this
handbook and in all demo scenarios.
""",
    "kb_psd2_sca_retry.md": """# Payments — EU card checkout and 3-D Secure (SCA)

## Overview
Under PSD2 Strong Customer Authentication (SCA), card payments from EU/EEA issuers must complete a
3-D Secure (3DS) challenge. Lumina's payment gateway raises error code E-3DS-01 when the issuer's
challenge times out and the gateway gives up before the authentication result returns.

## Symptoms
- Checkout on an EU-issued card stays on "Verifying your card", then fails with "3-D Secure timeout".
- Order status remains pending_3ds; the customer is not charged, or a temporary authorization is held.
- Gateway logs show E-3DS-01 with issuer region EU and challenge duration over 10 minutes.
- Often reported after a customer takes a long time at the bank's OTP screen or switches devices.

## Diagnostic checklist
- Confirm the error code is E-3DS-01 in Billing -> Payment Gateway -> Logs.
- Confirm the card issuer country is in the EU/EEA and the currency is EUR.
- Check whether any charge was captured; pending_3ds authorizations expire automatically after 7 days.
- Verify the gateway webhook endpoint returns 200 OK (Gateway -> Webhooks -> Recent deliveries).

## L1 runbook
1. Check the gateway log for E-3DS-01 and confirm the issuer region is EU/EEA.
2. Confirm no capture was made and note the order ID and payment ID.
3. Ask the customer to retry once in the same browser session.
4. If the retry fails with E-3DS-01 again, escalate to Billing Ops (L2) with order ID, payment ID and gateway log excerpt.

## Escalation criteria
Repeated E-3DS-01 failures (two or more) go to Billing Ops. The exact gateway retry configuration
and challenge-window setting are maintained by the on-call payments engineer and must be confirmed
by L2 before any change is communicated to the customer.

## Related
Refund policy, invoice VAT guide, webhook troubleshooting.
""",
    "kb_refund_policy.md": """# Billing — Refunds, duplicate charges and the EU 14-day withdrawal right

## Overview
Lumina bills per seat monthly or yearly. EU consumers have a 14-day right of withdrawal for new
subscriptions. Duplicate charges can happen when a gateway retry captures a second payment for the
same invoice; these are corrected in the payment gateway or with a refund.

## Symptoms
- "I was charged twice for one invoice" with two payment IDs on the same invoice.
- "I want to cancel and get a refund" within 14 days of the first purchase.
- Refund requests after the 14-day window, or for consumed usage.

## Diagnostic checklist
- Open Billing -> Invoices -> [invoice] and compare the payment list and payment IDs.
- Check the purchase date, plan, seat count and whether the workspace used more than the Starter limit.
- Check whether the second charge came from a gateway retry (same idempotency key) or a customer resubmit (different key).
- For EU customers, confirm the country on the billing profile.

## L1 runbook
1. Identify every payment on the invoice and their payment IDs and capture timestamps.
2. Confirm the invoice period, plan and whether the charge was captured or only authorized.
3. Check whether the customer qualifies for a withdrawal (EU billing profile, within 14 days).
4. Do not promise an amount. Escalate to Billing Ops (L2) with invoice ID, payment IDs and the customer's request.

## Escalation criteria
All refunds and ledger corrections need Billing Ops approval. L2 confirms the refund method (void
vs refund), the amount, and any courtesy credit before the customer is told.

## Related
EU payments and SCA, invoice VAT guide.
""",
    "kb_sso_saml_setup.md": """# Auth — Single sign-on (SAML) configuration and common errors

## Overview
Business workspaces can enforce SAML SSO with Okta, Microsoft Entra ID (Azure AD), Google Workspace
and other IdPs. Lumina acts as the Service Provider. Each workspace has its own Entity ID, ACS URL
and signing certificates under Settings -> SSO.

## Symptoms
- "Signature validation failed" or "X.509 certificate expired" when signing in through SSO.
- "Invalid scoped entity" or an Entity ID mismatch error from the IdP.
- Users loop back to the IdP login page, or only admins can sign in.

## Diagnostic checklist
- Compare the IdP signing certificate thumbprint with the active certificate in Lumina SSO -> Certificates.
- Check the certificate rotation date in the IdP and whether the IdP signs with RSA-SHA256.
- Compare the Audience URI / Entity ID configured in the IdP with the value shown in Lumina SSO -> Metadata.
- Confirm the SAML Response is signed (not only the assertion) if "Signed AuthnRequests" is enabled.
- Check the workspace slug: Entity IDs include the slug after /sso/.

## L1 runbook
1. Capture the exact error message and the IdP name from the sign-in screen.
2. Open Settings -> SSO -> Certificates and note the active certificate fingerprint and expiry date.
3. Open Settings -> SSO -> Metadata and copy the Entity ID and ACS URL.
4. Escalate to the Security team (L2) with the error text, IdP name, Entity ID and certificate fingerprint.

## Escalation criteria
Any change to certificates, Entity ID aliases or assertion signing is done with the workspace owner
and confirmed by L2 Security. Do not disable SSO enforcement to work around an error.

## Related
Invite links and 2FA recovery.
""",
    "kb_invite_2fa.md": """# Auth — Team invites, invite links and two-factor (2FA) recovery

## Overview
Workspace owners and admins invite members by email. Invite links expire after 72 hours. Two-factor
authentication (TOTP authenticator app) can be reset by a workspace admin after identity
verification. Recovery codes are shown once at 2FA enrollment.

## Symptoms
- "This invitation link has expired" when a new member tries to accept.
- "I lost my phone / authenticator and cannot sign in" (2FA).
- An invited user never receives the email, or lands on the wrong workspace.

## Diagnostic checklist
- Check Workspace -> Members -> Invites for the invite status (pending, expired, accepted).
- Check whether the invitee domain is allowed under Security -> Domains (SSO or domain restriction).
- For 2FA: confirm the user's email domain and whether a workspace owner/admin is available to verify identity.
- Confirm the user tried a recovery code from Settings -> Security -> Recovery codes.

## L1 runbook
1. Find the invite or member record and note its status and creation time.
2. For an expired invite, resend the invite so a fresh 72-hour link is issued.
3. For 2FA, ask the user to try one unused recovery code and confirm the last successful sign-in time.
4. If identity cannot be verified or no recovery code works, escalate to L2 Security with the member ID and verification notes.

## Escalation criteria
Admin-initiated 2FA resets require the workspace owner or admin to confirm the request, and an L2
agent to record the action. Never bypass SSO or email verification to restore access.

## Related
SAML SSO setup.
""",
    "kb_export_limits.md": """# Data — CSV import, encoding and export limits

## Overview
Lumina imports CSV files up to 50,000 rows per upload and exports tables as CSV. The plain CSV
export downloads at most 10,000 rows; the "CSV (all rows, ZIP)" export has no row limit but is
capped at 250,000 rows per file and is split automatically. CSV files must be UTF-8 (with or
without BOM), comma-delimited, with a header row.

## Symptoms
- After CSV import, Korean or accented characters appear garbled ("???", "Ã©").
- The exported CSV has fewer rows than the table (for example exactly 10,000 rows).
- The import preview shows all columns in one column (wrong delimiter), or fails on a date column.

## Diagnostic checklist
- Check the file encoding: UTF-8 vs Excel's legacy EUC-KR/CP949 or Windows-1252 "CSV (Comma delimited)".
- Check the delimiter (comma vs semicolon) and whether a header row exists.
- For exports: note the export format and whether the export history shows "complete" or "partial".
- For large tables: check the row count and whether the API async export is available.

## L1 runbook
1. Reproduce with the customer's file or export name and capture the error or preview screenshot.
2. Confirm the file format settings (encoding, delimiter, header row) and the row count.
3. Check Workspace -> Exports -> History for the status (complete, partial, failed).
4. Escalate to Data Platform (L2) if the preview is still garbled after saving as UTF-8 or if an export is marked partial.

## Escalation criteria
Data Platform confirms the fix for files over 250,000 rows, partial exports and API async export
issues. Do not ask the customer to send files containing personal data over email.

## Related
API rate limits and batch endpoint.
""",
    "kb_email_delivery.md": """# Email — Notification deliverability, SPF, DKIM and DMARC

## Overview
Lumina sends notification email from no-reply@mail.lumina.app. Workspaces that use a custom sending
domain must authenticate DNS with DKIM (three CNAME records), SPF and a DMARC record. Without
authentication, mail lands in spam or is rejected by strict receivers.

## Symptoms
- Invite and notification emails land in spam or are silently dropped.
- Bounces show "DKIM: fail" or "SPF: softfail" in the message headers.
- The customer added the CNAME records but Lumina still shows "Not verified".

## Diagnostic checklist
- Open Domain settings -> Email authentication and check DKIM, SPF and DMARC status.
- Confirm the three DKIM CNAME records match exactly (including the trailing dot where shown).
- Confirm there is exactly one SPF TXT record per domain and that it includes include:mail.lumina.app.
- Check DNS propagation with any resolver; changes can take up to 48 hours.
- Check the suppression list for bounced or complained recipients.

## L1 runbook
1. Ask for the affected recipient address, domain and one message's full headers (as an attachment).
2. Confirm the sending domain's authentication status in Domain settings.
3. Check the suppression list and recent bounce reasons.
4. Escalate to Integrations (L2) for repeated DKIM failures, DMARC policy conflicts or suppression-list removals.

## Escalation criteria
Deliverability changes to a customer's DNS are owned by the customer; L2 confirms any required
record values or suppression-list changes before the customer is told.

## Related
Invites and 2FA.
""",
    "kb_api_rate_limits.md": """# API — Rate limits, 429 responses and the batch endpoint

## Overview
The Lumina REST API limits requests per API key per minute. Starter allows 60 requests/minute with
a burst of 20; Team allows 300/minute with a burst of 60; Business allows 600/minute with a burst of
100. Exceeding the limit returns HTTP 429 with a Retry-After header. All retried writes should keep
the same Idempotency-Key.

## Symptoms
- 429 Too Many Requests spikes during a sync or export job.
- "Rate limit exceeded" in API logs, usually after a pagination loop or a webhook retry storm.
- Duplicate records when a client retries without an Idempotency-Key.

## Diagnostic checklist
- Note the 429 count, the endpoint path and the Retry-After value.
- Check the workspace plan and the rate limit (requests/minute and burst).
- Check for loops: a webhook handler calling back into the API on every event.
- Check whether batch operations could replace per-item requests.

## L1 runbook
1. Ask for the API request IDs, endpoint paths and timestamps of the 429 responses.
2. Confirm the plan's rate limit and burst from the table above.
3. Check API logs -> Rate-limit events for the affected key.
4. Escalate to Integrations (L2) if the 429s continue with a compliant backoff or the limit looks wrong for the plan.

## Escalation criteria
L2 confirms quota changes, custom limits or batch-endpoint issues. Never advise disabling retries
without a backoff and idempotency plan.

## Related
Data export and batch endpoint.
""",
    "kb_mobile_sync.md": """# Mobile — Offline editing and sync conflicts

## Overview
The Lumina mobile app (iOS/Android) lets users edit tasks offline. App builds before 5.4.2 used
last-write-wins merging, which could overwrite newer edits when two devices synced. From 5.4.2, a
conflict creates a "conflicted copy" of the older edit and keeps it for 30 days.

## Symptoms
- "My edits disappeared after the app synced" or "I edited offline and it got overwritten".
- A task shows content from another team member, or an older version.
- A "conflicted copy" item appears in the project.
- Reports mostly from users on old app versions or who edited on two devices offline.

## Diagnostic checklist
- Ask for the app version (Settings -> About) and device platform.
- Check the item's Version history (item menu -> Version history) for edits around the sync time.
- Check the app's Sync -> Conflicts screen for a conflicted copy.
- Check which devices were offline at the same time in Workspace -> Activity.

## L1 runbook
1. Confirm the app version, device and the exact item name with edits.
2. Open the item's version history and locate the version before the conflicting sync.
3. Ask the user to check Sync -> Conflicts for a conflicted copy.
4. Escalate to Mobile (L2) if no version or conflicted copy exists, or if data was lost on 5.4.2 or later.

## Escalation criteria
L2 confirms any manual data restoration and file-level sync issues. Never promise that overwritten
text can be recovered until the version history has been checked.

## Related
Team invites and 2FA.
""",
    "kb_vat_invoices.md": """# Billing — Invoices, VAT numbers and currency

## Overview
Invoices are issued at the end of each billing period. A valid VAT ID on the billing profile
reverses the charge to the reverse-charge mechanism for B2B customers inside the EU. Invoice
currency follows the billing profile country (EUR, USD, KRW, GBP).

## Symptoms
- "Please add my VAT number to last month's invoice".
- "The invoice shows 20% VAT but I am a business outside my country".
- "I need to change the invoice currency / billing name".

## Diagnostic checklist
- Check Billing -> Billing profile for the VAT ID and validation status (VIES).
- Check whether the invoice is already locked (invoices are final after 7 days).
- Check the billing country and plan.

## L1 runbook
1. Compare the VAT ID on the profile with the customer's request and note the invoice number.
2. Check if the invoice is within the 7-day editable window.
3. Escalate to Billing Ops (L2) for VAT validation failures, foreign VAT IDs or credit notes.

## Escalation criteria
VAT corrections, credit notes and invoice reissues are performed by Billing Ops only.

## Related
Refunds and duplicate charges.
""",
}

# Extra non-KB text that is used to simulate context stuffing in the baseline arm.
BASELINE_EXTRA_DOCS = [
    "kb_product_overview.md",
]


def all_kb_documents() -> list[tuple[str, str]]:
    """All knowledge-base documents as (filename, text) pairs."""
    return list(KB_DOCS.items())


def get_doc(filename: str) -> str:
    return KB_DOCS[filename]
