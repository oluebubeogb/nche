<?php

use Illuminate\Support\Facades\Schedule;

Schedule::command('billing:remind')->dailyAt('08:00');
Schedule::command('billing:expire')->dailyAt('08:10');
Schedule::command('usage:notify')->hourly();
Schedule::command('events:purge-ips')->dailyAt('02:20');
Schedule::command('events:ensure-partitions')->monthlyOn(1, '02:40');
Schedule::command('bots:sync-ranges')->dailyAt('03:10');
Schedule::command('nche:alerts')->everyMinute()->withoutOverlapping();
Schedule::command('nche:hostnames-recheck')->dailyAt('04:15');
