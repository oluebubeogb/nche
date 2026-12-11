<?php

namespace App\Http\Controllers;

use App\Models\AuditLog;
use Illuminate\Http\Request;
use Inertia\Inertia;

class AuditController extends Controller
{
    public function index(Request $request)
    {
        $entries = AuditLog::query()->where('account_id', $request->user()->account_id)->orderByDesc('ts')->limit(200)
            ->get(['id', 'user_id', 'action', 'target', 'ip_trunc', 'ts']);

        return Inertia::render('Audit/Index', ['entries' => $entries]);
    }

    public function export(Request $request)
    {
        $accountId = $request->user()->account_id;

        return response()->streamDownload(function () use ($accountId) {
            $out = fopen('php://output', 'w');
            fputcsv($out, ['time', 'user', 'action', 'target', 'ip']);
            AuditLog::query()->where('account_id', $accountId)->orderByDesc('ts')->limit(10000)->cursor()->each(function ($row) use ($out) {
                // Prefix cells that start with formula characters so spreadsheets do not execute them.
                $safe = fn ($v) => preg_match('/^[=+\-@\t\r]/', (string) $v) ? "'".$v : (string) $v;
                fputcsv($out, [$safe($row->ts), $safe($row->user_id), $safe($row->action), $safe($row->target), $safe($row->ip_trunc)]);
            });
            fclose($out);
        }, 'audit-log.csv', ['Content-Type' => 'text/csv']);
    }
}
