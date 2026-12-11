<script setup>
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const props = defineProps({ token: String, email: String })
const form = useForm({ token: props.token, email: props.email || '', password: '', password_confirmation: '' })
</script>
<template>
    <GuestFrame kicker="New password" title="Choose something long." lede="Ten characters at least. Then sign in again.">
        <form class="card" @submit.prevent="form.post('/reset')">
            <label><span class="lab"><Icon name="Mail" :size="14" /> Email</span> <input v-model="form.email" type="email"></label>
            <label><span class="lab"><Icon name="KeyRound" :size="14" /> Password</span> <input v-model="form.password" type="password"></label>
            <label>Confirm <input v-model="form.password_confirmation" type="password"></label>
            <p v-for="(error, key) in form.errors" :key="key" class="error">{{ error }}</p>
            <button class="btn" type="submit">Update</button>
        </form>
    </GuestFrame>
</template>
