<script setup>
import { Link, useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const form = useForm({ name: '', account: '', email: '', password: '', password_confirmation: '' })
</script>
<template>
    <GuestFrame kicker="Free plan" title="One site. Ten thousand decisions." lede="Start on Free, then step up to Starter or Pro when the traffic does.">
        <form class="card" @submit.prevent="form.post('/register')">
            <label><span class="lab"><Icon name="Users" :size="14" /> Your name</span> <input v-model="form.name"></label>
            <label><span class="lab"><Icon name="Shield" :size="14" /> Account name</span> <input v-model="form.account"></label>
            <label><span class="lab"><Icon name="Mail" :size="14" /> Email</span> <input v-model="form.email" type="email"></label>
            <label><span class="lab"><Icon name="KeyRound" :size="14" /> Password</span> <input v-model="form.password" type="password"></label>
            <label>Confirm <input v-model="form.password_confirmation" type="password"></label>
            <p v-for="(error, key) in form.errors" :key="key" class="error">{{ error }}</p>
            <button class="btn" type="submit"><Icon name="UserPlus" :size="16" /> Create account</button>
            <p><Link href="/login">I already have an account</Link></p>
        </form>
    </GuestFrame>
</template>
