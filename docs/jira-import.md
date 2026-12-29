# Import Jira requirements

In a BlindSpot project, choose **Requirements → Import Jira**.

- **Connect Jira Cloud:** enter the Jira site (for example,
  `example.atlassian.net`), project key and optional acceptance criteria custom
  field ID. Choose Authorize and import, grant consent on Atlassian's page, and
  return to the requirements library. The backend must have its Atlassian OAuth
  app configured first; see the backend branch's
  [Jira import setup](https://github.com/Au2026KnowledgeCapstone/BlindSpotBE/blob/feat/jira-requirement-import/docs/jira-import.md).
- **Upload CSV:** use an authorized Jira issue export (UTF-8) with Issue key,
  Issue Type, Summary, Description, and Acceptance Criteria if you have that
  field. This works without OAuth setup.

Imported epics and stories show their Jira key, type, parent (if available), and
source text in the existing review dialog. Review explicit criteria and approve
before selecting a requirement in a validation run. Missing criteria must be
added by the PM. No Jira changes or automatic synchronization occur, and repeat
imports leave existing requirements unchanged.

For a synthetic demo, the sample CSV in the backend setup guide imports an epic
without criteria and a story with an explicit criterion; review and approve the
story, then run it against a demo application.
