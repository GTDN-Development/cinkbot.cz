-- PostgreSQL 18. Take two snapshots in separate transactions around the slow
-- window. Counters cover the whole instance. Discard deltas across a reset.
SELECT now() AS sampled_at,
       current_setting('fsync') AS fsync,
       current_setting('synchronous_commit') AS synchronous_commit,
       current_setting('track_wal_io_timing') AS track_wal_io_timing,
       w.stats_reset AS wal_reset, w.wal_bytes, w.wal_fpi, w.wal_buffers_full,
       io.*,
       c.stats_reset AS checkpoint_reset, c.num_timed, c.num_requested,
       c.write_time AS checkpoint_write_ms, c.sync_time AS checkpoint_sync_ms
FROM pg_stat_wal w
CROSS JOIN pg_stat_checkpointer c
CROSS JOIN (
  SELECT max(stats_reset) AS io_reset, sum(writes) AS wal_writes, sum(fsyncs) AS wal_fsyncs,
         sum(write_time) AS wal_write_ms, sum(fsync_time) AS wal_fsync_ms
  FROM pg_stat_io
  WHERE object = 'wal'
) io;
