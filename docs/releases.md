# Release verification

The [Verify workflow](../.github/workflows/verify.yml) runs on pull requests, merge groups, pushes to main and release branches, on demand and weekly. Push a candidate to `release/<name>` to verify it before moving main. Release branches, manual runs and weekly runs include a [standalone recovery drill](self-hosting.md#upgrade-and-rehearse-recovery). The jobs use disposable services and synthetic data. They need no production credentials.

## Making the checks mandatory

After the first successful workflow run, select **Release checks** in the [ruleset for main](https://github.com/GTDN-Development/cinkbot.cz/settings/rules). Require pull requests and a passing result from GitHub Actions before merging. The job fails if the build, database tests, document validation or any of the three browser jobs fail or are skipped. The workflow file alone cannot restrict direct pushes. Where direct pushes are allowed, gate the production deploy on that result for the exact revision.

Confirm the rule with a failing test in a disposable pull request. Confirm that the merge is blocked and verify the same change after fixing the test. Only private repositories upload traces of failed synthetic tests. They expire after three days. Reproduce failures locally before sharing redacted diagnostics.

## Scheduled invoice email

Deploy the app and worker from the same revision. Upgrade the worker before enabling scheduled email in the app. Older versions do not recognize `sendTime` in template terms. Issue-only templates retain the original storage format. Check a scheduled PDF in a test mailbox before using live SMTP. Before rolling back, turn off automatic delivery on affected schedules and reconcile queued messages.

## Upgrading from schema 0030

1. Rehearse on an isolated copy with outbound mail disabled. Save a database backup, a separate backup of the logo and stamp bucket, and the configuration needed to restore them. Verify a historical PDF uses the expected images.
2. Pause writes and stop the old worker before switching releases. The old worker can still send queued invoice text after a cancellation. Wait for in-flight SMTP handoffs to finish. Review any uncertain deliveries before attempting a resend.
3. Check that the following read-only query returns zero for both counts. If it finds a cross-profile reference, investigate the original record before migrating. Do not assign a contact by name.

   ```sql
   select 'invoice' as source, count(*) as mismatches
   from invoice i join customer c on c.id = i.customer_id
   where i.organization_id <> c.organization_id
   union all
   select 'recurring_invoice', count(*)
   from recurring_invoice r join customer c on c.id = r.customer_id
   where r.organization_id <> c.organization_id;
   ```

4. Apply migrations once with the new application image. Migration 0031 adds delivery review checks, 0032 adds audit fields and directory receipts, and 0033 enforces contact ownership in PostgreSQL. Allow for an index build and constraint validation. The upgrade test in `pnpm test` exercises the transition from a populated 0030 database with queued mail.
5. Confirm the application reports the expected migration receipt and `/healthz` returns 200. Start the new worker on the same commit, check its [heartbeat and queue](self-hosting.md) and reconcile cancelled or uncertain deliveries. Check app and worker revisions separately in Railway. Compare the public web revision in Vercel if the release includes web changes.
6. Resume writes after verifying sign-in, a known document, its payment history and a filtered download. A rollback after new writes requires reconciling those writes and mail deliveries with the saved snapshot. Keep the original data available while verifying an isolated restore.

## Production checks outside CI

- Alert when the combined worker logs have no successful tick for five minutes, a due message waits ten minutes, jobs are exhausted or the queue query fails. Test both notification and recovery in a non-production environment.
- Test actual mail delivery and a returned message on controlled addresses. The startup SMTP probe only verifies the transport.
- Keep bank ingestion disabled until the original bank messages have been checked against statements following the [bank notice checklist](bank-notices.md). Verify real accounting imports, including duplicates and credit notes, with the target application using [accounting exports](accounting-exports.md).
