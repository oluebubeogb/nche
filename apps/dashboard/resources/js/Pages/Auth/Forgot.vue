<script setup>
import { useForm, usePage } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const form = useForm({ email: '' })
const page = usePage()
</script>
<template>
    <GuestFrame kicker="Reset" title="We'll send a fresh link." lede="If that inbox is registered, the mail is on its way.">
        <form class="card" @submit.prevent="form.post('/forgot')">
            <p v-if="page.props.flash.success" class="flash"><Icon name="Sparkles" :size="16" /> {{ page.props.flash.success }}</p>
            <label><span class="lab"><Icon name="Mail" :size="14" /> Email</span> <input v-model="form.email" type="email"></label>
            <button class="btn" type="submit">Send link</button>
        </form>
    </GuestFrame>
</template>
