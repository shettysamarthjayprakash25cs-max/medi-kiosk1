# Medi-Kiosk Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Role Separation & No Self-Promotion**: Users cannot register as `admin` or self-verify a doctor account (`verificationStatus: 'verified'`). Only the bootstrapped clinic admin (`shettysamarthjayprakash.25cs@saividya.ac.in` with `email_verified == true`) or `/admins/{uid}` members can approve doctor accounts.
2. **Consent Before Medical Intake**: Every patient record requires `consentGiven == true` and a valid `consentTimestamp`.
3. **Patient Data Ownership & Doctor Authorization Boundary**: Patients can only read and write their own profile, intake summaries, medical reports, and appointments. Verified doctors can only read/update records for patients whose `authorizedDoctorIds` array explicitly includes the doctor's UID.
4. **Immutable Original Patient Responses & Audit Trail**: On `intakes/{intakeId}`, `originalTranscript`, `aiSummary`, `patientId`, and `createdAt` are immutable after creation. Doctor corrections write only to `doctorEditedSummary`, `editHistory`, `status`, `reviewedByDoctorId`, `reviewedByDoctorName`, `doctorNotes`, and `updatedAt`.
5. **PII Isolation**: Doctor personal emails and license numbers live in `doctors/{doctorId}` (owner/admin read only), while `doctors_public/{doctorId}` exposes only non-PII clinical directory fields (`fullName`, `qualification`, `specialisation`, `hospitalName`, `verificationStatus`).
6. **Verified Identity & Strict Timestamps**: All writes require `request.auth != null && request.auth.token.email_verified == true`, valid path IDs (`^[a-zA-Z0-9_\-]+$`), strict `hasAll`/`hasOnly` key checks, and `request.time` timestamp validation.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Admin Promotion**: Writing `/users/{uid}` with `role: 'admin'`. -> `PERMISSION_DENIED`
2. **Doctor Self-Verification on Create**: Writing `/doctors/{uid}` with `verificationStatus: 'verified'`. -> `PERMISSION_DENIED`
3. **Doctor Self-Verification on Update**: Updating `/doctors/{uid}` `verificationStatus` from `'pending'` to `'verified'` as non-admin. -> `PERMISSION_DENIED`
4. **Shadow Field Injection on Patient**: Creating `/patients/{uid}` with extra ghost field `isVip: true`. -> `PERMISSION_DENIED`
5. **Consent Bypass**: Creating `/patients/{uid}` with `consentGiven: false`. -> `PERMISSION_DENIED`
6. **Unverified Doctor Reading Patient**: Unverified doctor calling `get` on `/patients/{patientId}` even if listed. -> `PERMISSION_DENIED`
7. **Unauthorized Verified Doctor Reading Patient**: Verified doctor calling `get` on `/patients/{otherPatientId}` not in `authorizedDoctorIds`. -> `PERMISSION_DENIED`
8. **Blanket List Query Scraping**: Doctor or patient calling `list` on `/patients` without `authorizedDoctorIds` or `uid` filter. -> `PERMISSION_DENIED`
9. **Transcript Tampering by Doctor**: Authorized doctor trying to overwrite `originalTranscript` or `aiSummary` on `/intakes/{id}`. -> `PERMISSION_DENIED`
10. **Unverified Email Write**: Authenticated token with `email_verified: false` attempting any write. -> `PERMISSION_DENIED`
11. **Path ID Poisoning**: Creating `/intakes/../../bad_id` or a 500-char document ID. -> `PERMISSION_DENIED`
12. **Client Timestamp Forgery**: Creating `/reports/{id}` with backdated `createdAt` not matching `request.time`. -> `PERMISSION_DENIED`
