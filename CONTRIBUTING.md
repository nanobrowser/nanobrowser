# Contributing to Nanobrowser

The best way to help is to [open an issue](https://github.com/nanobrowser/nanobrowser/issues/new/choose). Report a bug, suggest an idea, or tell us about a mistake in the documentation. If you have a question, ask it in [GitHub Discussions](https://github.com/nanobrowser/nanobrowser/discussions).

## Why we ask for issues

Only collaborators can open pull requests. Coding agents can write a lot of code quickly, but one maintainer cannot review it all. A clear issue is quick to read, and the maintainer can use coding agents to build the fix.

After you open an issue:

1. The maintainer reads it and may ask you for details.
2. If the issue is accepted, the maintainer does the work. Not every idea is accepted, and we can't promise a date.
3. When your idea, or a fix for the bug you reported, is released, we thank you by your GitHub username in the release notes and link to your issue.

## What makes a good issue

**Using AI is fine. AI slop is not.** You can use AI to investigate or to help you write, but you are responsible for what you post. Before you post:

- **Check it.** Make sure everything you say is true. For a bug, follow your own steps and see it happen.
- **Cut it.** Remove everything that doesn't help explain the problem.
- **Make it clear.** Use short sentences and simple words.

Search for an existing issue first. Write about one bug or one idea per issue. Remove API keys, passwords and personal data.

### A good bug report

- **What happened**, and what you expected.
- **Steps to reproduce it.** Use as few steps as you can. Include your prompt if you used one, and the address of a public page where it happens if there is one.
- **How often it happens.** For example, every time, or 2 out of 5 tries.
- **Your setup.** Nanobrowser version, operating system, browser and its version, and the provider and model if you used one.
- **The exact error message or a screenshot**, if you have one.

If you think you know the cause, tell us in a few lines. Say if it is a guess.

> **Bad:** The agent's interaction subsystem exhibits suboptimal robustness when handling dynamic form elements, potentially due to a race condition.
>
> **Good:** The agent picks the wrong date on example.com/booking. My prompt was "Book a room for March 5". It clicks March 4, 3 out of 3 tries. Nanobrowser 0.3.0, Windows 11, Chrome 150, Anthropic claude-sonnet-5-6.

### A good idea

- **The problem.** Describe a real task you tried, and what was difficult or impossible.
- **What you want Nanobrowser to do.** You don't need to say how to build it.
- **Your workaround**, if you have one.

### What we may close

- AI slop: long, vague or unchecked text.
- Bugs we can't reproduce, after we have asked for details.
- Issues with several bugs or ideas in them.

If we close your issue, you are welcome to post a clearer one.

## Security

Do not report security problems in public issues. See [SECURITY.md](SECURITY.md).

## License

Nanobrowser uses the [Apache License 2.0](LICENSE). Anything you submit for us to include in Nanobrowser, such as code in an issue, is under the same license.
