# HackHub documentation

This folder contains current system and product documentation. Start with:

| Topic | Document |
|---|---|
| System components, data flow, user attributes and roles | [ARCHITECTURE.md](ARCHITECTURE.md) |
| API endpoints, request shapes and access requirements | [API_SPEC.md](API_SPEC.md) |
| Product/design intent and current user flows | [design/README.md](design/README.md) |
| Preliminary India review of commercial recommendations | [privacy-commercial-use-india.md](privacy-commercial-use-india.md) |
| Hackathon catalogue sources and refresh process | [SCRAPERS.md](SCRAPERS.md) |
| Local UI walkthrough | [DEMO.md](DEMO.md) |
| Test and release evidence | [qa/README.md](qa/README.md) |

## Recommendations and roles

Organic recommendations are ranked inside HackHub. Sponsored hackathons are
returned separately, clearly labeled, and matched using profile skills,
interests and preferred event format only after the user opts in. This choice
defaults to off and can be withdrawn in account settings. Profile data is not
sent to sponsors.

The current roles are `student` and `admin`. New registrations default to
`student`; profile editing cannot change a role, and admin routes are restricted
to `admin`. No additional account roles are currently defined.

These are technical controls and product descriptions, not a determination of
compliance with any particular privacy law. Legal terms and deployment choices
require review for the jurisdictions where HackHub operates.
