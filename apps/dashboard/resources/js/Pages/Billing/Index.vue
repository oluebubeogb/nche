<script setup>
import { useForm } from '@inertiajs/vue3'
import AppShell from '../../Components/AppShell.vue'
import EmptyState from '../../Components/EmptyState.vue'
import Icon from '../../Components/Icon.vue'

defineProps({ plans: Array, subscription: Object, payments: Array, provider: String })
const form = useForm({ plan: 'starter', months: 1 })
const naira = (kobo) => '₦' + Math.round((kobo || 0) / 100).toLocaleString()
</script>
<template>
    <AppShell>
        <p class="kicker" style="display:flex;align-items:center;gap:8px"><Icon name="CreditCard" :size="14" /> Billing · {{ provider }}</p>
        <div class="top">
            <div>
                <h1>Prepaid, and pleasantly simple.</h1>
                <p class="lede">Twelve months are billed as ten. After a five-day grace, the account returns to Free. Protection does not vanish at the first limit.</p>
            </div>
        </div>
        <section class="prices">
            <article v-for="(plan, index) in plans" :key="plan.code" class="card" :class="index % 2 ? 'tint-gold' : 'tint-pine'">
                <h2>{{ plan.name }}</h2>
                <div class="stat">{{ naira(plan.price_kobo_monthly) }}</div>
                <p class="muted">{{ plan.checkout_enabled ? 'Ready when you are' : 'Included, or arriving later' }}</p>
            </article>
        </section>
        <form class="card row" style="margin-top: 18px" @submit.prevent="form.post('/app/billing/checkout')">
            <label>Plan
                <select v-model="form.plan"><option value="starter">Starter</option><option value="pro">Pro</option></select>
            </label>
            <label>Months
                <select v-model="form.months"><option :value="1">1</option><option :value="3">3</option><option :value="12">12 (two months included)</option></select>
            </label>
            <button class="btn" type="submit"><Icon name="ArrowRight" :size="16" /> Pay</button>
        </form>
        <section class="card" style="margin-top: 18px">
            <h2>Payments</h2>
            <EmptyState v-if="!payments.length" title="No invoices yet" body="When you pay for Starter or Pro, the receipt lands in this list." icon="Inbox" />
            <table v-else>
                <tbody>
                    <tr v-for="payment in payments" :key="payment.id">
                        <td>{{ payment.provider }}</td>
                        <td>{{ payment.plan_code }}</td>
                        <td>{{ naira(payment.amount_kobo) }}</td>
                        <td>{{ payment.status }}</td>
                        <td>{{ payment.provider_reference }}</td>
                    </tr>
                </tbody>
            </table>
        </section>
    </AppShell>
</template>
