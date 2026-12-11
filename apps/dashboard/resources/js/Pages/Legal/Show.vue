<script setup>
defineProps({ title: String, body: String })
</script>
<template>
    <main class="main" style="max-width: 760px">
        <p class="kicker">Draft · lawyer review required</p>
        <h1>{{ title }}</h1>
        <p>{{ body }}</p>
    </main>
</template>
