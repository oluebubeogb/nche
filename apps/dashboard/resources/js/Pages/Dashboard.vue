<script setup>
import { when } from '../format.js'
import { Link } from '@inertiajs/vue3'
import AppShell from '../Components/AppShell.vue'
import EmptyState from '../Components/EmptyState.vue'
import Icon from '../Components/Icon.vue'
import StatValue from '../Components/StatValue.vue'

defineProps({ account: Object, plan: Object, sites: Number, used: Number, blocks: Number, recent: Array })
</script>
<template>
    <AppShell>
        <p class="kicker">{{ account.name }}</p>
        <div class="top">
            <div>
                <h1>The gate is quiet until it isn’t.</h1>
                <p class="lede">Your watchman is on duty. Add a site, set a rule, and the live log fills itself in.</p>
            </div>
            <Link class="btn" href="/app/sites"><Icon name="Plus" :size="16" /> Add a site</Link>
        </div>
        <section class="grid">
            <article class="card tint-pine">
                <p class="stat-label"><Icon name="Shield" :size="16" /> Plan</p>
                <div class="stat"><StatValue :text="plan?.name || 'Free'" /></div>
            </article>
            <article class="card tint-gold">
                <p class="stat-label"><Icon name="Globe" :size="16" /> Sites</p>
                <div class="stat"><StatValue :value="sites" /></div>
            </article>
            <article class="card">
                <p class="stat-label"><Icon name="Activity" :size="16" /> Decisions this month</p>
                <div class="stat"><StatValue :value="used" /></div>
            </article>
            <article class="card tint-clay">
                <p class="stat-label"><Icon name="Bot" :size="16" /> Blocks, last day</p>
                <div class="stat"><StatValue :value="blocks" /></div>
            </article>
        </section>
        <section class="card" style="margin-top: 18px">
            <h2 style="display:flex;align-items:center;gap:8px"><Icon name="Eye" /> Recent decisions</h2>
            <EmptyState v-if="recent.length === 0" title="Nothing to report yet" body="The first visitor decision will land here. It is a good kind of quiet." icon="Sparkles" />
            <div v-else class="table-wrap"><table>
                <thead><tr><th>When</th><th>Path</th><th>Decision</th><th>Reason</th></tr></thead>
                <tbody>
                    <tr v-for="event in recent" :key="event.id">
                        <td>{{ when(event.ts) }}</td>
                        <td>{{ event.path }}</td>
                        <td><span class="pill" :class="event.decision">{{ event.decision }}</span></td>
                        <td>{{ event.reason }}</td>
                    </tr>
                </tbody>
            </table></div>
        </section>
    </AppShell>
</template>
