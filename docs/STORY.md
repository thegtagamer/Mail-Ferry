# Why MailFerry exists

**Version:** 1.0.0  
**Author:** Abhishek Dey — M.S. Computer Science & Machine Learning, George Mason University (alumni)

---

## The short version

When a university retires your student mailbox, forwarding is not a backup. MailFerry was built so alumni — and anyone else leaving an Outlook world for Gmail — can export their mail and bring it home before the door closes.

---

## The longer story

I completed a master’s in computer science and machine learning at **George Mason University**. Nearly two years after graduating, I’m an alum — and like many Mason alumni, I watched the university change how alumni email works.

GMU’s student and alumni mailboxes live on **Microsoft 365** (Outlook / Office 365), not a personal Gmail inbox. As Microsoft’s education licensing and storage costs shifted, Mason moved alumni away from full mailboxes toward a lighter model: an **`@gmualumni.org` forwarding address**. New mail sent to that alumni address can forward to a personal inbox. What it does *not* do is keep the old mailbox alive.

Once the institutional account is deactivated:

- You can no longer sign in to the old Outlook / Microsoft 365 mailbox
- Historical mail, folders, and attachments in that account are no longer reachable through the alumni forwarder
- Research threads, OpenReview / IEEE signups, community lists, and years of correspondence sit on the wrong side of a shutdown if you haven’t exported them

That was the problem I hit personally. I had a large archive of active academic and research email tied to my Mason address. There was no first-class “send everything to my Gmail” button. Manual forward-or-download did not scale.

So I built **MailFerry** — a desktop app that:

1. Explains how to **export** Outlook data on **macOS (`.olm`)** and **Windows (`.pst`)**
2. Helps you **connect a personal Gmail** account (including guided Google Cloud / OAuth setup when needed)
3. Runs a **wizard** to migrate messages into Gmail labels you can browse forever

MailFerry was born out of crisis, then shaped into something others can reuse. It is **open source (MIT)** so people in the same bind — Mason alumni or anyone migrating Outlook → Gmail — can use it, report bugs, leave comments, request features, and improve it.

> Official Mason context (for accuracy): see [Changes to Alumni Email Service](https://its.gmu.edu/knowledge-base/changes-to-alumni-email-service/) (ITS). Forwarding ≠ mailbox backup; export before deactivation.
