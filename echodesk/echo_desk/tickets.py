"""Synthetic support ticket set: 12 issue families x 4 variants = 48 tickets.

Design goals (theme 02 "Never Solve It Twice"):
* Every family repeats 4 times: an original report, a chat paraphrase, a second
  customer's email with different wording, and a Korean-language chat message.
  The repeats are deliberately phrased differently so that only *semantic*
  shared memory (a learning written after the first fix) can resolve them fast.
* The first occurrence of each family needs diagnosis + L2 confirmation; the
  human-approved fix becomes a shared learning in Meko.
* ``Fix steps`` and ``keywords`` are ground truth used by the scripted L2
  reviewer and by the quality rubric. The agents never see them.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .models import Ticket


@dataclass
class Family:
    family_id: str
    category: str
    title: str
    kb_doc: str
    phrases: list[str]
    root_cause: str
    fix_steps: list[str]
    aliases: list[str]
    keywords: list[str]
    variants: list[dict[str, str]] = field(default_factory=list)


FAMILIES: list[Family] = [
    Family(
        family_id="EU-3DS-TIMEOUT",
        category="Payments",
        title="EU checkout fails with 3DS timeout",
        kb_doc="kb_psd2_sca_retry.md",
        phrases=["3ds", "3-d secure", "3 d secure", "sca", "eu card", "european", "checkout", "결제", "타임아웃", "인증"],
        root_cause="EU issuers require SCA; the gateway retry policy for 3DS challenge timeouts (E-3DS-01) was missing.",
        fix_steps=[
            "In Billing -> Payment Gateway, enable the SCA retry policy (PSD2 SCA retry v2) for the EU region.",
            "Raise the 3-D Secure challenge window from 10 to 30 minutes for EU issuers.",
            "Retry only the 3-D Secure authentication step with the original idempotency key; error E-3DS-01 clears on the retry.",
            "Confirm the issuer webhook callback returns 200 OK and the order state moves from pending_3ds to paid.",
            "If the issuer still times out, ask the customer to wait 15 minutes and retry once with a different EU card (max 3 retries per order).",
        ],
                aliases=["3DS timeout", "3-D Secure", "3DS", "SCA failure", "SCA authentication",
            "Strong Customer Authentication", "EU card payment failed", "EU cards", "European cards",
            "E-3DS-01", "checkout failed EU", "pending_3ds", "OTP screen timeout", "bank OTP timeout",
            "3DS 타임아웃", "EU 카드 결제 실패", "인증 타임아웃", "결제 타임아웃", "카드 결제 실패"],
        keywords=["PSD2", "retry", "challenge", "30 minutes", "idempotency", "E-3DS-01", "pending_3ds"],
        variants=[
            {
                "channel": "email", "customer": "Marta Kowalska", "language": "en",
                "subject": "EU checkout fails with 3DS timeout",
                "body": "Hi support, several customers on our Team plan in Poland cannot finish checkout. After entering their card they see 'Verifying your card' for a while and then it fails with a 3-D Secure timeout (the gateway log shows E-3DS-01, issuer region EU). The orders stay pending. Can you help? Order ID ORD-55210.",
            },
            {
                "channel": "chat", "customer": "Jonas Weber", "language": "en",
                "subject": "3DS challenge timing out for EU cards",
                "body": "Hey, our checkout is failing for EU cards at the 3-D Secure step. Customers wait on the bank OTP screen and then get a timeout. Error E-3DS-01. It happens on more than one card.",
            },
            {
                "channel": "email", "customer": "Sofia Rossi", "language": "en",
                "subject": "Card payment fails at SCA authentication in Europe",
                "body": "Hello, we are based in Italy and card payments from European-issued cards fail after the Strong Customer Authentication challenge. The checkout page shows a generic error and the payment never completes; our orders stay in pending_3ds. This started this week and blocks all EU customers.",
            },
            {
                "channel": "chat", "customer": "민수 (EU 지사)", "language": "ko",
                "subject": "EU checkout fails with 3DS timeout (Korean customer)",
                "body": "안녕하세요, EU 카드로 결제할 때 3DS 인증 단계에서 타임아웃이 나면서 결제가 실패해요. 'Verifying your card'에서 한참 있다가 E-3DS-01 오류가 뜨고 주문은 pending_3ds로 남습니다. 여러 카드에서 똑같이 발생합니다.",
            },
        ],
    ),
    Family(
        family_id="DUPLICATE-CHARGE",
        category="Billing",
        title="Duplicate card charge for one invoice",
        kb_doc="kb_refund_policy.md",
        phrases=["duplicate charge", "charged twice", "double charge", "two charges", "two payments", "twice", "중복", "이중"],
        root_cause="A gateway retry captured a second payment on the same invoice (two payment IDs, same idempotency key).",
        fix_steps=[
            "In Billing -> Invoices, open the invoice and confirm two captured payments with different payment IDs.",
            "Void the duplicate payment in the payment gateway console if it is still in the same settlement batch; otherwise issue a full refund for the second charge.",
            "Attach both payment IDs to the Billing Ops ticket and note duplicate-charge code CHG-DUP-02.",
            "Add a 10% credit to the next invoice only when the duplicate came from a gateway retry, not a customer resubmit.",
            "Reply to the customer with the refund reference and the 5-10 business day timeline.",
        ],
                aliases=["duplicate charge", "duplicate payment", "charged twice", "double charge", "two payments",
            "two charges", "two card payments", "same invoice twice", "payment id twice", "CHG-DUP-02",
            "중복 결제", "이중 청구", "두 번 결제", "카드 두 번", "같은 인보이스 중복", "결제 두 번"],
        keywords=["two captured payments", "void", "refund", "CHG-DUP-02", "10% credit", "5-10 business day"],
        variants=[
            {
                "channel": "email", "customer": "Daniel Park", "language": "en",
                "subject": "Duplicate charge for the same invoice",
                "body": "Hi, our card was charged twice for one invoice this month. The invoice page lists two payments with different payment IDs (PAY-90871 and PAY-90872) for the same Team plan renewal. Could you check and refund the duplicate? Invoice INV-77120.",
            },
            {
                "channel": "chat", "customer": "Priya Nair", "language": "en",
                "subject": "Charged twice on one invoice",
                "body": "We got charged twice for the same invoice - two charges, same day, same invoice number. It looks like a double charge from your card processor. Can you sort it out?",
            },
            {
                "channel": "email", "customer": "Lucas Silva", "language": "en",
                "subject": "Two card payments captured on invoice INV-77401",
                "body": "Hello billing, I see two card payments for invoice INV-77401 in our billing history. It was a monthly Team plan, so there should only be one payment. I did not resubmit anything; the page just spun and I clicked pay once. Please refund the extra payment.",
            },
            {
                "channel": "chat", "customer": "지원", "language": "ko",
                "subject": "Duplicate charge for one invoice (Korean customer)",
                "body": "이번 달 청구서에서 카드가 두 번 결제됐어요. 같은 인보이스에 payment ID가 두 개(PAY-90871, PAY-90872) 찍혀 있습니다. 중복 결제 같은데 환불해 주실 수 있나요? 인보이스는 INV-77120입니다.",
            },
        ],
    ),
    Family(
        family_id="REFUND-14DAY",
        category="Billing",
        title="EU 14-day withdrawal refund request",
        kb_doc="kb_refund_policy.md",
        phrases=["14 day", "14-day", "withdrawal", "cooling off", "refund", "청약철회", "환불"],
        root_cause="EU consumer withdrawal request within 14 days; needs the withdrawal credit REF-EU14 and downgrade to Free.",
        fix_steps=[
            "Confirm the purchase date is within 14 days and the plan was not consumed (usage below the Starter limit).",
            "In Billing -> Subscription, apply the EU withdrawal credit for the full invoice and waive the proration fee (code REF-EU14).",
            "Downgrade the workspace to Free at the end of the current billing period and keep the data for 30 days.",
            "If the 14-day window has passed, offer a courtesy prorated credit for the unused days instead and record the reason.",
            "Send the withdrawal confirmation email with the refund amount and the 5-10 business day timeline.",
        ],
                aliases=["14-day refund", "14 day withdrawal", "EU withdrawal", "withdrawal right", "cooling-off",
            "cooling off", "refund request", "cancel subscription refund", "changed my mind refund",
            "cancel purchase", "bought recently", "days ago", "cancel subscription", "REF-EU14", "청약 철회", "14일 환불", "14일 이내 환불", "전액 환불", "구독 취소 환불", "쿨링오프", "환불 요청"],
        keywords=["14 days", "withdrawal", "REF-EU14", "Free", "30 days", "5-10 business day"],
        variants=[
            {
                "channel": "email", "customer": "Emma Laurent", "language": "en",
                "subject": "Refund request within the 14-day withdrawal period",
                "body": "Bonjour, I subscribed to the Team plan 5 days ago and bought seats by mistake (I wanted the monthly Starter plan). As an EU consumer I would like to use my 14-day withdrawal right and get a full refund. Invoice INV-78003. Thank you.",
            },
            {
                "channel": "chat", "customer": "Noah Fischer", "language": "en",
                "subject": "Want to cancel and get a 14-day refund (bought 6 days ago)",
                "body": "Hi, I signed up 6 days ago and paid for a yearly plan. I barely used it. Can I cancel under the cooling off / 14 day withdrawal rule and get my money back?",
            },
            {
                "channel": "email", "customer": "Chloé Martin", "language": "en",
                "subject": "EU consumer withdrawal - cancel subscription and refund",
                "body": "Hello, I am in France and purchased the Business plan 4 days ago. I changed my mind and would like to withdraw from the subscription within 14 days and receive a refund of the full invoice. Please tell me what you need from me.",
            },
            {
                "channel": "chat", "customer": "하늘", "language": "ko",
                "subject": "EU 14-day withdrawal refund request (Korean customer)",
                "body": "EU에서 5일 전에 Team 플랜을 결제했는데 실수로 샀어요. 14일 이내라서 청약철회로 전액 환불받고 싶습니다. 인보이스 INV-78003, 쿨링오프 기간이라 들었어요.",
            },
        ],
    ),
    Family(
        family_id="SSO-SAML-SIGNATURE",
        category="Auth",
        title="SAML SSO fails: signature or certificate error",
        kb_doc="kb_sso_saml_setup.md",
        phrases=["saml", "sso", "signature", "certificate", "x509", "x.509", "idp", "assertion", "서명", "인증서"],
        root_cause="The IdP rotated its signing certificate; Lumina still verified against the old X.509 certificate.",
        fix_steps=[
            "In the IdP config, confirm the X.509 signing certificate is the one currently active in Lumina SSO -> Certificates (check the rotation date).",
            "Upload the current certificate in Lumina SSO -> Service Provider and re-enable 'Signed AuthnRequests'.",
            "Confirm the IdP signs the SAML Response with RSA-SHA256 and the Audience URI equals the value in Lumina SSO -> Metadata.",
            "Click Test SSO; a valid assertion should complete login without the 'signature validation failed' error.",
            "If the IdP rotates certificates every 6 months, add the next signing certificate to Lumina's certificate store before rotation.",
        ],
                aliases=["SAML signature failed", "signature validation failed", "SSO certificate error",
            "X.509 certificate", "X.509", "IdP certificate", "signing certificate", "certificate rotation",
            "Okta certificate", "SAML response signature invalid", "SAML assertion rejected", "SAML 서명 오류",
            "SSO 인증서", "SSO 로그인 실패", "서명 검증 실패", "인증서 교체"],
        keywords=["X.509", "certificate", "RSA-SHA256", "Signed AuthnRequests", "Audience URI", "Test SSO"],
        variants=[
            {
                "channel": "email", "customer": "Henrik Olsen", "language": "en",
                "subject": "SAML SSO failing with signature validation error",
                "body": "Hi, our Okta SSO stopped working this morning for everyone. After IdP login we get 'signature validation failed' on the Lumina page. Our Okta signing certificate was rotated last week, so I suspect the certificate. Workspace: acme-north. Can you help?",
            },
            {
                "channel": "chat", "customer": "Aisha Rahman", "language": "en",
                "subject": "SSO login fails - X.509 certificate error",
                "body": "Our team can't log in via SSO with Entra. It says the SAML response signature is invalid and mentions the X.509 certificate. It worked yesterday. We did not change anything on our side.",
            },
            {
                "channel": "email", "customer": "Tom Becker", "language": "en",
                "subject": "IdP assertion signature rejected after certificate rotation",
                "body": "Hello security team, after rotating our identity provider's signing certificate, Lumina rejects the SAML assertion with a signature validation error. We uploaded the new certificate to the IdP but not to Lumina. What exactly do we need to update on your side?",
            },
            {
                "channel": "chat", "customer": "도윤", "language": "ko",
                "subject": "SAML SSO fails: signature error (Korean customer)",
                "body": "Okta SSO로 로그인하면 'signature validation failed'가 뜹니다. IdP 인증서를 지난주에 교체했는데 X.509 인증서 오류인 것 같아요. 워크스페이스는 acme-north입니다.",
            },
        ],
    ),
    Family(
        family_id="SSO-SCOPED-ENTITY",
        category="Auth",
        title="Entra ID SSO returns 'invalid scoped entity'",
        kb_doc="kb_sso_saml_setup.md",
        phrases=["scoped entity", "invalid scoped", "entra", "azure ad", "entity id", "entity", "metadata", "엔티티"],
        root_cause="The Entity ID configured in Entra ID did not match the workspace's scoped Entity ID (missing the /sso/<slug> suffix).",
        fix_steps=[
            "Copy the exact Entity ID from Lumina SSO -> Metadata (it must include the workspace slug after /sso/).",
            "In the Entra ID Enterprise Application, replace the Identifier (Entity ID) with that value and save.",
            "Delete the old SAML token in the provider's test console and run Test SSO again; the invalid scoped entity error should clear.",
            "If your IdP requires the Identifier without a trailing slash, add a custom Entity ID alias in Lumina SSO -> Advanced.",
            "Confirm at least one admin can sign in before rolling out to the whole team.",
        ],
                aliases=["invalid scoped entity", "scoped entity error", "Entra ID SSO error", "Azure AD entity id",
            "Entity ID mismatch", "SAML entity id", "Identifier Entity ID", "workspace slug",
            "SAML app registration", "basic SAML configuration", "SSO 엔티티 오류", "Entra ID 로그인 오류",
            "Azure AD SSO", "엔티티 ID 불일치", "워크스페이스 slug"],
        keywords=["Entity ID", "/sso/", "Entra", "Identifier", "Test SSO", "alias"],
        variants=[
            {
                "channel": "email", "customer": "Grace Kim", "language": "en",
                "subject": "Entra ID SSO error: invalid scoped entity",
                "body": "Hi, we are setting up SSO with Microsoft Entra ID for workspace northwind. When we click sign in from Entra, Lumina shows 'invalid scoped entity'. I copied the identifier from the Entra Enterprise Application metadata. Could this be an Entity ID mismatch?",
            },
            {
                "channel": "chat", "customer": "Omar Haddad", "language": "en",
                "subject": "Azure AD SSO - invalid scoped entity",
                "body": "Trying to connect Azure AD (Entra) SSO. It redirects back with 'invalid scoped entity'. We used the Entity ID from our old workspace. How do we fix the entity ID?",
            },
            {
                "channel": "email", "customer": "Ines Costa", "language": "en",
                "subject": "SAML app registration: scoped entity error after changing workspace slug",
                "body": "Hello, we renamed our workspace slug last week and now Entra ID sign-in returns 'invalid scoped entity'. The Entra SAML app still has the old Identifier (Entity ID) in its Basic SAML Configuration. What should we update?",
            },
            {
                "channel": "chat", "customer": "서연", "language": "ko",
                "subject": "Entra ID SSO returns invalid scoped entity (Korean customer)",
                "body": "Entra ID(Azure AD)로 SSO를 설정했는데 로그인하면 'invalid scoped entity'가 뜹니다. 워크스페이스는 northwind이고 Entity ID가 안 맞는 것 같아요. metadata에 있는 값으로 바꾸면 될까요?",
            },
        ],
    ),
    Family(
        family_id="INVITE-LINK-EXPIRED",
        category="Auth",
        title="Team invitation link expired",
        kb_doc="kb_invite_2fa.md",
        phrases=["invite", "invitation", "invite link", "expired", "accept invite", "초대"],
        root_cause="Invite links expire after 72 hours; the invitee tried the old link. Resending issues a fresh link.",
        fix_steps=[
            "In Workspace -> Members -> Invites, check the invite status; links expire after 72 hours by default.",
            "Click 'Resend invite' to generate a fresh 72-hour link; the old link cannot be reused.",
            "If the workspace requires SSO, the invitee must accept through the SSO portal link rather than password signup.",
            "If the invitee's email domain is restricted, add that domain under Security -> Domains first.",
            "Confirm the invite appears as 'Accepted' in the Members list and that the role is correct.",
        ],
                aliases=["invite link expired", "invitation link expired", "invitation expired", "expired invite",
            "accept invite error", "resend invite", "invite link", "team invitation", "new member invite",
            "초대 링크 만료", "초대 재발송", "초대 수락 오류", "초대 메일", "팀원 초대", "초대 링크"],
        keywords=["72 hour", "Resend invite", "SSO portal", "Domains", "Accepted", "role"],
        variants=[
            {
                "channel": "email", "customer": "Ben Carter", "language": "en",
                "subject": "Invitation link expired before my teammate accepted",
                "body": "Hi, I invited a new teammate on Monday but he only tried to accept today. He says the invitation link has expired. Do I need to send a new invite, or can you reactivate the old one? Workspace: brightline.",
            },
            {
                "channel": "chat", "customer": "Maya Patel", "language": "en",
                "subject": "Can't accept invite - link expired",
                "body": "My manager sent me an invite to our Lumina workspace but the link says expired. I clicked it twice within an hour. Can it be resent?",
            },
            {
                "channel": "email", "customer": "Jae-won Oh", "language": "en",
                "subject": "New member stuck: expired invitation link and SSO",
                "body": "Hello, we invited a contractor (external domain) to workspace modo. The invite link expired after a couple of days. Also our workspace enforces SSO - when we resend, how should the contractor accept the invitation so the role is correct?",
            },
            {
                "channel": "chat", "customer": "유진", "language": "ko",
                "subject": "Team invitation link expired (Korean customer)",
                "body": "어제 초대한 팀원이 오늘 초대 링크를 눌렀는데 만료됐다고 나옵니다. 초대 메일을 다시 보내야 하나요? 워크스페이스는 brightline이고 SSO도 쓰고 있습니다.",
            },
        ],
    ),
    Family(
        family_id="TWO-FA-RECOVERY",
        category="Auth",
        title="Lost 2FA device — account recovery",
        kb_doc="kb_invite_2fa.md",
        phrases=["2fa", "two-factor", "authenticator", "recovery code", "mfa", "otp", "2단계", "인증기", "분실"],
        root_cause="The user lost the authenticator device; recovery is an admin-verified 2FA reset (code AUTH-2FA-RST) plus re-enrollment.",
        fix_steps=[
            "Ask the user to try one unused recovery code from the list shown at 2FA enrollment (Settings -> Security -> Recovery codes).",
            "If no recovery code is available, verify the user's identity with a workspace owner or admin via a signed email from the registered domain.",
            "In Workspace -> Members -> user -> Security, reset 2FA as an admin and log the request with code AUTH-2FA-RST.",
            "Ask the user to enroll a new authenticator and download the new recovery codes immediately.",
            "Confirm the user can sign in and reopen the account; close the ticket only after a successful login.",
        ],
                aliases=["lost 2FA", "lost authenticator", "authenticator lost", "2FA recovery", "MFA reset",
            "recovery code", "2FA reset", "two-factor prompt", "OTP app gone", "lost phone 2FA",
            "2단계 인증 초기화", "OTP 기기 분실", "인증기 분실", "2단계 인증", "복구 코드", "휴대폰 분실 2FA"],
        keywords=["recovery code", "owner or admin", "AUTH-2FA-RST", "reset 2FA", "enroll", "sign in"],
        variants=[
            {
                "channel": "email", "customer": "Laura Meyer", "language": "en",
                "subject": "Lost my phone - cannot log in because of 2FA",
                "body": "Hello, I lost my phone and the authenticator app with it. I can't get past the two-factor prompt to sign in to our workspace. I don't have the recovery codes with me. What can I do? I am a member, and our workspace owner is a colleague.",
            },
            {
                "channel": "chat", "customer": "Kofi Mensah", "language": "en",
                "subject": "2FA authenticator lost - need MFA reset",
                "body": "Hi, I broke my phone. The Microsoft Authenticator with my Lumina 2FA code is gone. Can you reset MFA on my account? I can prove who I am with our workspace admin.",
            },
            {
                "channel": "email", "customer": "Anna Novak", "language": "en",
                "subject": "No access: lost authenticator device and no OTP codes",
                "body": "Dear auth team, my laptop was stolen with my phone. The two-factor OTP app is gone, and I cannot find my printed recovery codes. Please tell me the process to recover access to my Lumina account; my admin (the workspace owner) is copying on this email for approval.",
            },
            {
                "channel": "chat", "customer": "승민", "language": "ko",
                "subject": "Lost 2FA device — account recovery (Korean customer)",
                "body": "휴대폰을 잃어버려서 2단계 인증(OTP)을 못 들어갑니다. 복구 코드도 가지고 있지 않아요. 워크스페이스 owner인 동료가 이메일로 승인해 줄 수 있습니다. 2FA 초기화가 가능한가요?",
            },
        ],
    ),
    Family(
        family_id="CSV-IMPORT-ENCODING",
        category="Data",
        title="CSV import shows garbled characters (encoding)",
        kb_doc="kb_export_limits.md",
        phrases=["csv", "import", "encoding", "garbled", "utf-8", "euc-kr", "cp949", "한글 깨짐", "인코딩"],
        root_cause="The CSV was saved in Excel's legacy EUC-KR/CP949 encoding; Lumina imports UTF-8 only.",
        fix_steps=[
            "Re-save the CSV as UTF-8 (Comma delimited) from Excel or a text editor; Lumina imports UTF-8 with or without BOM only.",
            "Check the preview: headers must be in the first row and the delimiter must be a comma, not a semicolon.",
            "If the data came from EUC-KR or CP949 Excel, use File -> Save As -> CSV UTF-8 (Comma delimited) instead of plain CSV.",
            "Re-upload the file in Workspace -> Import; the preview should show Korean text correctly before you confirm.",
            "For files over 50,000 rows, split the CSV into chunks of 25,000 rows with a header row in each file.",
        ],
                aliases=["CSV garbled", "CSV encoding", "UTF-8 import", "EUC-KR", "CP949", "Korean text garbled",
            "garbled characters", "broken characters", "CSV save as", "import preview", "한글 깨짐",
            "CSV 인코딩 오류", "가져오기 깨짐", "엑셀 CSV", "인코딩 문제"],
        keywords=["UTF-8", "Comma delimited", "EUC-KR", "CP949", "preview", "25,000 rows"],
        variants=[
            {
                "channel": "email", "customer": "Minji Choi", "language": "en",
                "subject": "CSV import shows garbled Korean text",
                "body": "Hi, when I import our task CSV the Korean text shows up as ??? and broken characters in the preview. I saved the file from Excel with the default settings. Our file has about 1,200 rows. How should I save the CSV so you import it correctly?",
            },
            {
                "channel": "chat", "customer": "Tomasz Zielinski", "language": "en",
                "subject": "Import CSV - encoding problem",
                "body": "Importing a CSV and all accented characters are garbled. It came from Excel. The import preview is wrong even before I confirm. What encoding do you need - UTF-8?",
            },
            {
                "channel": "email", "customer": "Seo-yeon Lim", "language": "en",
                "subject": "Excel CSV import: Korean characters broken (EUC-KR file)",
                "body": "Hello data team, our file contains Korean and some German names. When uploaded, the preview shows broken characters instead of Korean. We use Korean Excel 2019, which saves CSV in EUC-KR by default. The file is 60,000 rows. Could you confirm the correct way to save and split it?",
            },
            {
                "channel": "chat", "customer": "현우", "language": "ko",
                "subject": "CSV import shows garbled characters (Korean customer)",
                "body": "엑셀에서 CSV로 저장해서 가져오기를 하면 한글 깨짐이 심해요. ???로 나옵니다. 인코딩이 문제인 것 같은데 UTF-8로 어떻게 저장하나요? 파일은 1,200줄입니다.",
            },
        ],
    ),
    Family(
        family_id="EXPORT-ROWS-TRUNCATED",
        category="Data",
        title="Export truncated: only 10,000 rows downloaded",
        kb_doc="kb_export_limits.md",
        phrases=["export", "truncated", "only 10000", "10,000", "missing rows", "download", "내보내기", "누락"],
        root_cause="The plain CSV export is capped at 10,000 rows; the full export is 'CSV (all rows, ZIP)' or the async API export.",
        fix_steps=[
            "Open Workspace -> Exports and switch the format from CSV to 'CSV (all rows, ZIP)' - the plain CSV export is capped at 10,000 rows.",
            "Apply at most one filter per export; multiple tag filters are applied as OR and can silently drop rows.",
            "For tables over 250,000 rows, use GET /v1/exports?async=true and download the signed file URL when it is ready.",
            "Check the export history: a 'partial' status means a column type error stopped rows early; fix the date column to ISO-8601.",
            "Re-run the export and confirm the downloaded row count matches the total shown at the top of the table.",
        ],
                aliases=["export truncated", "only 10,000 rows", "only 10000 rows", "missing export rows",
            "CSV export limit", "export partial", "download truncated", "rows missing", "full export",
            "all rows ZIP", "내보내기 누락", "내보내기 10000", "내보내기 잘림", "전체 내보내기", "CSV 내보내기"],
        keywords=["CSV (all rows, ZIP)", "10,000 rows", "filter", "async=true", "partial", "ISO-8601"],
        variants=[
            {
                "channel": "email", "customer": "Nora Lindqvist", "language": "en",
                "subject": "CSV export only contains 10,000 rows",
                "body": "Hi, I exported our project table to CSV but the downloaded file has exactly 10,000 rows, while the table shows about 42,000 tasks. Some rows are missing. I used the standard CSV export and one tag filter. How do I get the full export?",
            },
            {
                "channel": "chat", "customer": "Rahul Verma", "language": "en",
                "subject": "Export is truncated",
                "body": "Our CSV download is truncated - only 10,000 rows and the rest are missing. Our table has 80k rows. Is this a limit? What's the way to export everything?",
            },
            {
                "channel": "email", "customer": "Claire Dubois", "language": "en",
                "subject": "Export history shows partial - rows missing from download",
                "body": "Bonjour, our table has 12,500 rows but the export file stops at 10,000. The export history says the job finished, and there is a second export marked 'partial' from yesterday. We need all rows including the custom date column. Can you check?",
            },
            {
                "channel": "chat", "customer": "지호", "language": "ko",
                "subject": "Export truncated: only 10,000 rows (Korean customer)",
                "body": "프로젝트 테이블을 CSV로 내보내기 했는데 정확히 10,000줄에서 잘려요. 실제로는 42,000개 태스크가 있는데 누락이 생깁니다. 전체 내보내기는 어떻게 하나요?",
            },
        ],
    ),
    Family(
        family_id="EMAIL-DKIM-FAIL",
        category="Email",
        title="Notification emails go to spam — DKIM not aligned",
        kb_doc="kb_email_delivery.md",
        phrases=["dkim", "spf", "dmarc", "spam", "deliverability", "bounce", "email headers", "스팸", "메일"],
        root_cause="The custom sending domain's DKIM CNAME records were incomplete and the SPF record lacked include:mail.lumina.app.",
        fix_steps=[
            "In Domain settings -> Email authentication, copy the three CNAME records (DKIM keys) and add them to your DNS zone exactly as shown.",
            "Add or update the SPF TXT record to include include:mail.lumina.app and confirm there is only one SPF record per domain.",
            "Publish a DMARC record (v=DMARC1; p=none; rua=mailto:dmarc@yourdomain) and wait for DNS propagation (up to 48 hours).",
            "Click 'Verify DNS' in Lumina and confirm DKIM, SPF and DMARC all show a green check.",
            "If emails still land in spam, ask recipients to allowlist no-reply@mail.lumina.app while DNS propagates.",
        ],
                aliases=["DKIM fail", "DKIM not verified", "SPF record", "SPF softfail", "DMARC record",
            "emails to spam", "land in spam", "deliverability", "email authentication",
            "custom sending domain", "CNAME record", "bounce", "스팸 처리", "메일 인증", "DKIM 오류", "SPF 레코드",
            "스팸으로", "발신 도메인"],
        keywords=["CNAME", "DKIM", "include:mail.lumina.app", "DMARC", "Verify DNS", "48 hours"],
        variants=[
            {
                "channel": "email", "customer": "Victor Hugo", "language": "en",
                "subject": "Our notification emails go to spam - DKIM fail",
                "body": "Hi, we added our custom sending domain billing@mail.acme.fr, but the notification emails land in spam. The message headers show 'dkim=fail' and 'spf=softfail'. We already added two CNAME records from your settings page. What is missing?",
            },
            {
                "channel": "chat", "customer": "Fatima Zahra", "language": "en",
                "subject": "Emails to spam - SPF/DKIM records",
                "body": "Customers aren't getting our Lumina invite emails, they go to spam. Our domain shows not verified for email authentication. We put in the DKIM cname but maybe not all three? What SPF and DMARC do we need?",
            },
            {
                "channel": "email", "customer": "Julia Nowak", "language": "en",
                "subject": "DKIM not verified after adding CNAME - deliverability issue",
                "body": "Hello, our email authentication page shows DKIM as 'pending' and DMARC missing. We added one CNAME record last week. Invites from our custom domain keep bouncing or landing in spam. Can you list exactly which DNS records we need and why it may still be pending?",
            },
            {
                "channel": "chat", "customer": "수빈", "language": "ko",
                "subject": "Notification emails go to spam - DKIM fail (Korean customer)",
                "body": "커스텀 발신 도메인을 연결했는데 초대 메일이 자꾸 스팸으로 가고 DKIM fail이 뜹니다. SPF 레코드도 확인해 주세요. DMARC는 아직 설정하지 않았습니다.",
            },
        ],
    ),
    Family(
        family_id="API-429-BURST",
        category="API",
        title="API returns 429 Too Many Requests during burst",
        kb_doc="kb_api_rate_limits.md",
        phrases=["429", "rate limit", "too many requests", "burst", "retry-after", "throttle", "api", "호출 제한"],
        root_cause="The client exceeded the per-minute / burst limit; the fix is honoring Retry-After with backoff/jitter and switching bulk work to the batch endpoint.",
        fix_steps=[
            "Read the Retry-After header on the 429 response and pause that client for the given number of seconds before retrying.",
            "Check the plan's rate limit: Starter allows 60 requests/minute with a burst of 20; Business allows 600/minute with a burst of 100.",
            "Switch bulk jobs to the batch endpoint POST /v1/batch (up to 100 operations per call) to stay under the per-minute limit.",
            "Add exponential backoff with jitter (1s, 2s, 4s ... max 30s) and reuse the same Idempotency-Key on retries.",
            "Confirm the 429 rate drops to zero in API logs -> Rate-limit events; if it persists, check for a looping webhook.",
        ],
                aliases=["API 429", "429 Too Many Requests", "rate limit exceeded", "rate limit", "burst limit",
            "too many requests", "Retry-After", "throttle", "API rate limit", "nightly sync 429",
            "batch endpoint", "호출 제한 429", "API 레이트 리밋", "분당 호출 제한", "야간 동기화", "재시도"],
        keywords=["Retry-After", "burst", "60 requests", "POST /v1/batch", "backoff", "Idempotency-Key"],
        variants=[
            {
                "channel": "email", "customer": "Diego Fernández", "language": "en",
                "subject": "API returns 429 Too Many Requests during nightly sync",
                "body": "Hi, our nightly sync started getting 429 Too Many Requests from your API. We run about 1,000 single-item requests in a burst every night on the Business plan. Response includes a retry-after header but our job retries immediately and it gets worse. How should we call the API?",
            },
            {
                "channel": "chat", "customer": "Hannah Lee", "language": "en",
                "subject": "Hitting rate limit 429 on API",
                "body": "We're getting a lot of 429 errors when pushing tasks to the API. It's above the rate limit I guess. Is there a batch endpoint? Also what's the limit on the Team plan?",
            },
            {
                "channel": "email", "customer": "Arjun Mehta", "language": "en",
                "subject": "API 429 Too Many Requests during burst retries",
                "body": "Hello integrations, our worker hits HTTP 429 after a few hundred calls in a minute (we are on Business). We also see duplicate tasks because we retry without waiting for the Retry-After interval. Our webhook handler calls back into the API whenever it receives an event. Please advise on backoff and the batch endpoint.",
            },
            {
                "channel": "chat", "customer": "예린", "language": "ko",
                "subject": "API returns 429 Too Many Requests (Korean customer)",
                "body": "야간 동기화 중에 API에서 429 too many requests가 계속 나옵니다. 분당 호출 제한(burst) 때문인 것 같아요. Retry-After 헤더는 있지만 지금은 바로 재시도하고 있습니다. batch endpoint가 있나요?",
            },
        ],
    ),
    Family(
        family_id="MOBILE-SYNC-CONFLICT",
        category="Mobile",
        title="Mobile app: edits overwritten after offline sync conflict",
        kb_doc="kb_mobile_sync.md",
        phrases=["mobile", "offline", "sync", "conflict", "overwritten", "conflicted copy", "동기화", "오프라인"],
        root_cause="Older mobile builds (<5.4.2) used last-write-wins; after updating, the older edit is kept as a 'conflicted copy' or in Version history.",
        fix_steps=[
            "Ask the user to update the Lumina mobile app to 5.4.2 or later (Settings -> About shows the version); older builds used an unsafe last-write-wins merge.",
            "In the app's Sync -> Conflicts screen, open the conflict copy; the overwritten edit is kept as '<task name> (conflicted copy)' for 30 days.",
            "Copy the text from the conflicted copy back into the task and save while online.",
            "If the conflicted copy is missing, restore the item from Version history (item menu -> Version history -> restore the version before the sync).",
            "Ask the user to open the app while online at least once a day so the sync queue flushes before conflicts accumulate.",
        ],
                aliases=["offline edits lost", "offline edits overwritten", "sync conflict", "mobile overwritten",
            "conflicted copy", "version history", "edits disappeared", "offline sync", "mobile app sync",
            "sync queue", "동기화 충돌", "오프라인 편집 유실", "편집 내용 덮어", "동기화 덮어", "오프라인 수정"],
        keywords=["5.4.2", "conflicted copy", "30 days", "Version history", "Sync", "online"],
        variants=[
            {
                "channel": "email", "customer": "Elena Petrova", "language": "en",
                "subject": "Edits made offline were overwritten after the mobile app synced",
                "body": "Hi, I edited three tasks offline on the train (iPhone, app version 5.2.0). When the phone connected to Wi-Fi, my edits were overwritten by an older version written by my teammate. Is there any way to recover my text? This is the second time it happens.",
            },
            {
                "channel": "chat", "customer": "Sam Okafor", "language": "en",
                "subject": "Mobile offline edits lost - sync conflict",
                "body": "Android app: I wrote notes offline, then the app synced and my changes disappeared. Someone else edited the same task earlier. Is there a conflict copy or history somewhere?",
            },
            {
                "channel": "email", "customer": "Yuki Tanaka", "language": "en",
                "subject": "Two devices offline: mobile sync overwrote my task description",
                "body": "Hello mobile team, I use Lumina on an iPad and a Samsung phone. I edited a task description on both while offline over the weekend and after syncing, the phone version overwrote the tablet text. I'm on app 5.4.1. Can I restore the overwritten text?",
            },
            {
                "channel": "chat", "customer": "지민", "language": "ko",
                "subject": "Mobile app: edits overwritten after offline sync (Korean customer)",
                "body": "지하철에서 오프라인으로 작업을 수정했는데 앱이 동기화되면서 제 편집 내용이 덮어써졌어요. 아이폰 앱 버전은 5.2.0이고 두 번째입니다. conflicted copy나 version history에서 복구할 수 있나요?",
            },
        ],
    ),
]


FAMILY_BY_ID: dict[str, Family] = {f.family_id: f for f in FAMILIES}


def family_for_ticket(ticket: Ticket) -> Family | None:
    return FAMILY_BY_ID.get(ticket.family_id)


def build_categories() -> list[dict[str, Any]]:
    """Classifier categories and phrase lists for the offline triage reasoner."""
    cats: dict[str, dict[str, Any]] = {}
    for fam in FAMILIES:
        cat = cats.setdefault(fam.category, {"category": fam.category, "phrases": []})
        for p in fam.phrases:
            if p not in cat["phrases"]:
                cat["phrases"].append(p)
    return list(cats.values())


def generate_tickets(start_id: int = 1001) -> list[Ticket]:
    """48 tickets in round-robin order: round 1 = first encounter of every family,
    rounds 2-4 = the paraphrased repeats. Ticket IDs are T-1001 ... T-1048."""
    tickets: list[Ticket] = []
    seq = start_id
    for variant in range(4):
        for fam in FAMILIES:
            v = fam.variants[variant]
            tickets.append(
                Ticket(
                    id=f"T-{seq}",
                    channel=v["channel"],
                    customer=v["customer"],
                    subject=v["subject"],
                    body=v["body"],
                    created_at=f"2026-12-{(15 + variant):02d}T{9 + (seq % 8):02d}:15:00+09:00",
                    family_id=fam.family_id,
                    variant=variant,
                    language=v.get("language", "en"),
                )
            )
            seq += 1
    return tickets


def family_for_repeat(ticket_id: str) -> Ticket | None:
    for t in generate_tickets():
        if t.id == ticket_id:
            return t
    return None


def scripted_l2_review(ticket: Ticket) -> dict[str, Any]:
    """The scripted L2 reviewer's decision for a synthetic ticket.

    Returns the verified fix (ground truth) the human specialist would confirm.
    Used by the automated demo/eval; in the live UI a person clicks Approve instead.
    """
    fam = family_for_ticket(ticket)
    if not fam:
        return {
            "title": ticket.subject,
            "aliases": [],
            "steps": [
                "Reproduce the issue and confirm the affected account and error code.",
                "Apply the standard workaround documented by L2 and confirm with the customer.",
            ],
            "root_cause": "Confirmed by L2 during review.",
            "note": "Approved by L2 (scripted reviewer).",
        }
    return {
        "title": fam.title,
        "aliases": list(fam.aliases),
        "steps": list(fam.fix_steps),
        "root_cause": fam.root_cause,
        "note": f"Verified by L2 Support Lead (scripted reviewer) for {fam.family_id}.",
    }


def quality_rubric(resolution: str, family_id: str) -> float:
    """Fraction of the family's key fix terms present in the resolution text."""
    fam = FAMILY_BY_ID.get(family_id)
    if not fam or not fam.keywords:
        return 0.0
    text = (resolution or "").lower()
    hits = sum(1 for kw in fam.keywords if kw.lower() in text)
    return round(hits / len(fam.keywords), 3)
