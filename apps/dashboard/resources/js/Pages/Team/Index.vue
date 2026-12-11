<script setup>
import { useForm } from '@inertiajs/vue3'
import AppShell from '../../Components/AppShell.vue'
import Icon from '../../Components/Icon.vue'

defineProps({ members: Array })
const form = useForm({ name: '', email: '', role: 'viewer' })
</script>
<template>
    <AppShell>
        <p class="kicker" style="display:flex;align-items:center;gap:8px"><Icon name="Users" :size="14" /> Team</p>
        <h1>Who can open the dashboard</h1>
        <p class="lede">Invite an admin or a viewer. They get a temporary password by email.</p>
        <section class="card" style="margin-top: 18px">
            <table>
                <tbody>
                    <tr v-for="member in members" :key="member.id">
                        <td>{{ member.name }}</td>
                        <td>{{ member.email }}</td>
                        <td><span class="pill">{{ member.role }}</span></td>
                    </tr>
                </tbody>
            </table>
        </section>
        <form class="card tint-gold" style="margin-top: 18px" @submit.prevent="form.post('/app/team')">
            <h2>Add someone</h2>
            <label><span class="lab"><Icon name="Users" :size="14" /> Name</span> <input v-model="form.name"></label>
            <label><span class="lab"><Icon name="Mail" :size="14" /> Email</span> <input v-model="form.email" type="email"></label>
            <label>Role
                <select v-model="form.role"><option value="admin">admin</option><option value="viewer">viewer</option></select>
            </label>
            <button class="btn" type="submit"><Icon name="UserPlus" :size="16" /> Send access</button>
        </form>
    </AppShell>
</template>
