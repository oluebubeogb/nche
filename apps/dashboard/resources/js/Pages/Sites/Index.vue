<script setup>
import { Link, useForm } from '@inertiajs/vue3'
import AppShell from '../../Components/AppShell.vue'
import EmptyState from '../../Components/EmptyState.vue'
import Icon from '../../Components/Icon.vue'

defineProps({ sites: Array })
const form = useForm({ name: '', fail_mode: 'open' })
</script>
<template>
    <AppShell>
        <div class="top">
            <div>
                <p class="kicker" style="display:flex;align-items:center;gap:8px"><Icon name="Globe" :size="14" /> Sites</p>
                <h1>What you protect</h1>
            </div>
        </div>
        <div class="split">
            <section class="card">
                <EmptyState v-if="!sites.length" title="No sites yet" body="Name the first one. A free account can watch a single site." icon="Globe" />
                <table v-else>
                    <thead><tr><th>Name</th><th>Mode</th><th>Fail</th><th></th></tr></thead>
                    <tbody>
                        <tr v-for="site in sites" :key="site.id">
                            <td>{{ site.name }}</td>
                            <td>{{ site.mode }}</td>
                            <td>{{ site.fail_mode }}</td>
                            <td><Link :href="`/app/sites/${site.id}`">Open</Link></td>
                        </tr>
                    </tbody>
                </table>
            </section>
            <form class="card tint-pine" @submit.prevent="form.post('/app/sites')">
                <h2 style="display:flex;align-items:center;gap:8px"><Icon name="Plus" /> New site</h2>
                <label><span class="lab"><Icon name="Globe" :size="14" /> Name</span> <input v-model="form.name"></label>
                <label>If the API is down
                    <select v-model="form.fail_mode">
                        <option value="open">Allow the visitor</option>
                        <option value="closed">Block the visitor</option>
                    </select>
                </label>
                <p v-if="form.errors.name" class="error">{{ form.errors.name }}</p>
                <button class="btn" type="submit">Create</button>
            </form>
        </div>
    </AppShell>
</template>
