<script setup>
import { Link, useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const form = useForm({ email: '', password: '' })
</script>
<template>
    <GuestFrame kicker="Welcome back" title="The watch stays on." lede="A password first, then a quick code from your authenticator.">
        <form class="card" @submit.prevent="form.post('/login')">
            <label><span class="lab"><Icon name="Mail" :size="14" /> Email</span> <input v-model="form.email" type="email" autocomplete="username"></label>
            <label><span class="lab"><Icon name="KeyRound" :size="14" /> Password</span> <input v-model="form.password" type="password" autocomplete="current-password"></label>
            <p v-if="form.errors.email" class="error">{{ form.errors.email }}</p>
            <div class="row">
                <button class="btn" type="submit"><Icon name="LogIn" :size="16" /> Continue</button>
                <Link href="/forgot">Forgot password</Link>
                <Link href="/register">Create an account</Link>
            </div>
        </form>
    </GuestFrame>
</template>
