CONTRIBUTING GUIDELINES

1. Purpose

This document defines the development workflow for Creative AI Studio.

All contributors, including Claude Code and automated development agents, must follow these guidelines.

The objective is to maintain a stable, modular, secure and professional codebase.

2. Before Starting Any Task

Before modifying code:

1. Inspect the repository structure.
2. Read the relevant project documentation.
3. Check the current Git status.
4. Inspect existing implementations.
5. Identify dependencies and potential regressions.
6. Define the scope of the requested change.

Never assume that a feature does not exist without checking the codebase.

3. Development Branches

Use the following branch conventions:

* main: stable and verified code.
* feature/: new functionality.
* fix/: bug fixes.
* refactor/: internal code improvements.
* docs/: documentation changes.
* test/: testing improvements.
* claude/<track>-<topic>: parallel work by AI agents, limited to the paths of one track (PARALLEL_DEVELOPMENT.md, .github/tracks.json, checked by scripts/check_scope.py). Never merged automatically.

Do not introduce experimental changes directly into production code.

For significant changes, create a dedicated branch and use a pull request.

4. Commit Conventions

Use clear and descriptive commit messages.

Recommended prefixes:

* feat: New functionality.
* fix: Bug correction.
* refactor: Code restructuring.
* docs: Documentation updates.
* test: Test additions or modifications.
* perf: Performance improvements.
* security: Security improvements.
* chore: Maintenance tasks.

Examples:

* feat: add photo editing workspace
* fix: resolve image export failure
* docs: update installation instructions
* test: add media upload validation tests

Each commit should represent a logical change.

5. Code Organization

Keep modules independent and responsibilities clearly separated.

Avoid:

* Unnecessary coupling.
* Duplicate business logic.
* Giant components.
* Circular dependencies.
* Unclear file names.
* Mixing UI code with processing logic.

Use reusable services and components.

Follow the architecture documented in ARCHITECTURE.md.

6. Implementation Standards

Every implementation must include, where appropriate:

* Input validation.
* Error handling.
* Loading states.
* Empty states.
* Success and failure feedback.
* Accessibility.
* Responsive behavior.
* Automated tests.
* Documentation.

Avoid placeholder implementations in production features.

7. Testing

Run relevant tests before committing.

Depending on the change, use:

* TypeScript checks.
* ESLint.
* Unit tests.
* Integration tests.
* End-to-end tests.
* Production build checks.
* Media output validation.

Never report a test as successful unless it was actually executed.

If a test cannot run, explain why.

8. Pull Requests

Every significant pull request should explain:

1. Objective.
2. Changes introduced.
3. Files affected.
4. Dependencies added.
5. Tests performed.
6. Known limitations.
7. Potential risks.

Do not merge changes that introduce unresolved critical errors.

9. Dependency Management

Before adding a dependency:

* Check whether the project already contains an equivalent tool.
* Verify compatibility.
* Review its license.
* Evaluate security risks.
* Consider performance and maintenance.
* Explain why it is necessary.

Do not install packages without a clear technical purpose.

10. Media and AI Features

For image, video and audio processing:

* Preserve original files.
* Avoid destructive operations by default.
* Validate inputs.
* Verify output formats.
* Handle large files safely.
* Provide progress feedback.
* Test actual processing results.

For AI features:

* Document the model and version.
* Verify licensing.
* Document hardware requirements.
* Handle unavailable models.
* Never simulate a successful generation.

11. Error Handling

Errors must be:

* Captured appropriately.
* Logged without leaking secrets.
* Presented clearly to the user.
* Recoverable whenever possible.

Do not silently ignore processing failures.

12. Documentation Updates

Update documentation when introducing:

* New modules.
* New dependencies.
* New APIs.
* New environment variables.
* Architecture changes.
* AI model integrations.
* Installation requirements.

Keep README.md and PROJECT_STATUS.md synchronized with actual progress.

13. Review Checklist

Before considering a task complete:

* [ ]	Existing functionality preserved.
* [ ]	Code follows project architecture.
* [ ]	No secrets committed.
* [ ]	Inputs validated.
* [ ]	Errors handled.
* [ ]	Tests executed.
* [ ]	Build verified when applicable.
* [ ]	Documentation updated.
* [ ]	Actual limitations documented.
* [ ]	PROJECT_STATUS.md updated when relevant.

14. Final Rule

Code quality, security and functional correctness take priority over development speed.

Never sacrifice the integrity of the project to deliver an incomplete feature more quickly.
