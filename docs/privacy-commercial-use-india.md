# India review: personalized sponsored recommendations

**Review date:** 2026-12-02  
**Scope:** HackHub uses profile skills, interests, and preferred event format
to rank sponsored hackathons inside the product. It does not send those profile
details to sponsors.  
**Status:** Preliminary engineering review, not legal advice or a compliance
certification.

## What the product currently does

- Sponsored recommendations are separate from organic recommendations and are
  not returned unless the user has current, explicit consent.
- Consent defaults off, is recorded server-side with timestamps and a notice
  version, and can be withdrawn from account settings.
- The settings text names the profile attributes and ranking purpose. Sponsored
  cards display a sponsored label and sponsor name.
- The ranking service does not send profile data to the sponsor.

Relevant implementation and product documentation:
[consent and ranking architecture](ARCHITECTURE.md),
[API contract](API_SPEC.md), [web account settings](../apps/web/src/pages/Settings.jsx),
and [privacy notice](../apps/web/src/pages/legal/Privacy.jsx).

## India-specific issues to resolve before production

1. **Children and targeted advertising — release blocker.** HackHub is aimed at
   students, but the account model has no age field or age-assurance control.
   The Digital Personal Data Protection Act, 2023 defines a child as a person
   under 18, requires verifiable parental consent for processing children's
   data, and prohibits tracking, behavioural monitoring, and targeted
   advertising directed at children. Ranking sponsored events from a child's
   profile may fall within that prohibition. An opt-in checkbox alone does not
   resolve this issue. Decide whether minors may use HackHub and obtain Indian
   counsel's advice on age handling and the effect on sponsored ranking before
   enabling personalized sponsored placements in production.
2. **Commercial relationship disclosure.** The interface names the sponsor,
   but the project has not documented whether HackHub receives payment or
   another commercial benefit for a placement. Confirm the actual arrangement.
   If there is a material commercial relationship, disclose it plainly beside
   the consent choice and sponsored content; do not imply that placements are
   independent recommendations.
3. **Notice and rights operations.** The current notice describes the data and
   purpose, and settings support withdrawal, export, and account deletion.
   Before launch, identify the legal Data Fiduciary, confirm the applicable
   notice and grievance requirements, assign an accountable contact, and
   document how access, correction, erasure, consent withdrawal, and complaints
   are received and handled.
4. **Rules and commencement.** The Act and its rules have commencement and
   transition details that should be checked against the planned launch date.
   Have Indian counsel confirm which provisions apply on that date and whether
   any additional notice, security, processor, retention, or breach-response
   controls are required.
5. **Sponsor and provider boundaries.** Keep sponsor access limited to the
   placement information needed to run the promotion. Review sponsor
   agreements, subprocessors, retention/deletion, and incident handling. The
   product's current design says sponsor-side access to recommendation profile
   details is not part of the feature.

## Sources to review with counsel

- [Digital Personal Data Protection Act, 2023 — Gazette of India](https://egazette.gov.in/WriteReadData/2023/248045.pdf), especially sections 5, 6, 8, 9, and 11–14.
- [Official e-Gazette portal](https://egazette.gov.in/) — check the notified
  Digital Personal Data Protection Rules and commencement notifications that
  apply on the intended launch date.
- Consumer Protection Act, 2019 and the Central Consumer Protection Authority's
  2022 Guidelines for Prevention of Misleading Advertisements and Endorsements
  for Misleading Advertisements — review the actual sponsor relationship and
  how promoted listings are presented.

## Decision

The technical opt-in and separation of sponsor data are useful safeguards, but
they do not establish legal compliance. **Do not treat personalized sponsored
recommendations as cleared for production in India until the child-user issue,
commercial relationship disclosure, responsible legal entity/contact, and
applicable commencement requirements have been reviewed by qualified Indian
counsel.**
