# Capacity baseline

Recorded on 2026-12-11T18:17:45Z from this machine. Re-run `scripts/baseline.sh` on the VPS before go-live. The figures below are from the build environment unless you ran the script on `vmi3541295`.

```
$ uname -a
Linux cursor 6.12.115+ #1 SMP PREEMPT_DYNAMIC Fri Dec 11 16:44:57 UTC 2026 x86_64 x86_64 x86_64 GNU/Linux
$ nproc
4
$ free -h
               total        used        free      shared  buff/cache   available
Mem:            15Gi        10Gi       3.1Gi        11Mi       2.0Gi       4.8Gi
Swap:             0B          0B          0B
$ df -h /
Filesystem      Size  Used Avail Use% Mounted on
/dev/vdc        254G  7.9G  246G   4% /
```

Phase 1 container caps in docker-compose.yml: API 192m, dashboard 256m, queue worker 128m, scheduler 96m, Redis 128m (maxmemory 96mb). Postgres stays on the existing instance and is not bundled in production.
