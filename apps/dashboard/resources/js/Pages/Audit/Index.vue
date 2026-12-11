<script setup>
import { when } from '../../format.js'
import AppShell from '../../Components/AppShell.vue'
import EmptyState from '../../Components/EmptyState.vue'
import Icon from '../../Components/Icon.vue'
defineProps({ entries: Array })
</script>
<template>
    <AppShell>
        <p class="kicker">Audit</p>
        <div class="top">
            <div><h1>Who changed what</h1><p class="lede">Every settings change, key, lock and panic switch, newest first.</p></div>
            <a class="btn secondary" href="/app/audit.csv"><Icon name="Download" :size="16" /> Export CSV</a>
        </div>
        <section class="card">
            <EmptyState v-if="!entries.length" title="Nothing yet" body="Changes you and your team make will show up here." icon="FileText" />
            <div v-else class="table-wrap"><table>
                <thead><tr><th>When</th><th>Action</th><th>Target</th><th>IP prefix</th></tr></thead>
                <tbody><tr v-for="e in entries" :key="e.id"><td class="small">{{ when(e.ts) }}</td><td><span class="pill">{{ e.action }}</span></td><td><code>{{ e.target }}</code></td><td>{{ e.ip_trunc }}</td></tr></tbody>
            </table></div>
        </section>
    </AppShell>
</template>
