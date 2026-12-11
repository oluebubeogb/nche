<script setup>
import { when } from '../../format.js'
import { router } from '@inertiajs/vue3'
import { onMounted, onUnmounted, ref } from 'vue'
import AppShell from '../../Components/AppShell.vue'
import EmptyState from '../../Components/EmptyState.vue'

defineProps({ events: Array, sites: Array })
const refreshing = ref(false)
let timer
onMounted(() => {
    timer = setInterval(() => {
        refreshing.value = true
        router.reload({
            only: ['events'],
            preserveState: true,
            preserveScroll: true,
            onFinish: () => { refreshing.value = false },
        })
    }, 5000)
})
onUnmounted(() => clearInterval(timer))
</script>
<template>
    <AppShell>
        <p class="kicker" style="display:flex;align-items:center;gap:8px"><span class="pulse"></span> Live log</p>
        <div class="top">
            <div>
                <h1>What was decided</h1>
                <p class="lede">A fresh look every few seconds. Paths only, never query strings.</p>
            </div>
            <span v-if="refreshing" class="skeleton" style="width:120px"></span>
        </div>
        <section class="card">
            <EmptyState v-if="!events.length" title="The log is clear" body="When a rule blocks, slows, or samples a visit, it shows up here." icon="Inbox" />
            <div v-else class="table-wrap"><table>
                <thead><tr><th>When</th><th>Path</th><th>Decision</th><th>Reason</th><th>IP prefix</th></tr></thead>
                <tbody>
                    <tr v-for="event in events" :key="event.id">
                        <td>{{ when(event.ts) }}</td>
                        <td>{{ event.path }}</td>
                        <td><span class="pill" :class="event.decision">{{ event.decision }}</span></td>
                        <td>{{ event.reason }}</td>
                        <td>{{ event.ip_trunc }}</td>
                    </tr>
                </tbody>
            </table></div>
        </section>
    </AppShell>
</template>
