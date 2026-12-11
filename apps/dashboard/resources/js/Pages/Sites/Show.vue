<script setup>
import { Link, router, useForm, usePage } from '@inertiajs/vue3'
import { computed, ref } from 'vue'
import AppShell from '../../Components/AppShell.vue'
import EmptyState from '../../Components/EmptyState.vue'
import Icon from '../../Components/Icon.vue'
import StatValue from '../../Components/StatValue.vue'

const props = defineProps({
    site: Object, keys: Array, rules: Array, messages: Array, usage: Object, snippets: Object, preview: String,
    features: { type: Object, default: () => ({}) },
    gates: { type: Object, default: () => ({ locks: [], links: [], devices: [], faces: [], hostnames: [], alerts: {} }) },
    flash_once: { type: Object, default: () => ({}) },
})
const page = usePage()
const base = `/app/sites/${props.site.id}`
const tabs = [
    { id: 'overview', label: 'Overview', icon: 'LayoutDashboard' },
    { id: 'rules', label: 'Rules', icon: 'Shield' },
    { id: 'access', label: 'Access', icon: 'Link2' },
    { id: 'lock', label: 'Lock', icon: 'KeyRound' },
    { id: 'face', label: 'Face gate', icon: 'ScanFace' },
    { id: 'decoy', label: 'Decoy', icon: 'EyeOff' },
    { id: 'proxy', label: 'Proxy', icon: 'Globe' },
    { id: 'alerts', label: 'Alerts', icon: 'Bell' },
    { id: 'install', label: 'Install', icon: 'BookOpen' },
]
const initial = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('tab')
const tab = ref(tabs.some((t) => t.id === initial) ? initial : (props.flash_once?.enrol?.length ? 'lock' : props.flash_once?.invite ? 'face' : props.flash_once?.link ? 'access' : 'overview'))
function go(id) {
    tab.value = id
    const url = new URL(window.location.href)
    url.searchParams.set('tab', id)
    window.history.replaceState(window.history.state, '', url)
}
const has = (feature) => props.features?.[feature] === true
const planNote = (feature, plan) => has(feature) ? '' : `Available on ${plan} and above.`
const opts = { preserveScroll: true }

const messageMap = Object.fromEntries((props.messages || []).filter((row) => row.locale === 'en').map((row) => [row.key, row.value]))
const settings = useForm({
    name: props.site.name, fail_mode: props.site.fail_mode, ui_prefix: props.site.ui_prefix, cookie_name: props.site.cookie_name,
    class_prefix: props.site.class_prefix, theme: props.site.theme || {}, ui_classes: props.site.ui_classes || {}, messages: messageMap,
})
const rule = useForm({ template: 'ai', name: '', type: 'ip', scope: 'site', action: 'block', values: '', limit: 60, window_s: 60 })
const gateRule = useForm({ type: 'captcha', scope: '/login', values: '', action: 'block' })
const windowForm = useForm({ scope: '/admin/*', days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00', action: 'block' })
const keyForm = useForm({})
const panic = useForm({ mode: props.site.panic_mode || 'block' })
const linkForm = useForm({ label: '', scope: 'site', max_uses: 1, hours: 24 })
const minBoxes = computed(() => Math.max(2, Number(props.features?.lock_min_boxes || 2)))
const lockForm = useForm({ scope: '/admin/*', boxes: minBoxes.value, labels: [], window_seconds: 120, duress: '' })
const faceRule = useForm({ scope: '/vault/*' })
const faceInvite = useForm({ display_name: '', contact: '' })
const decoy = useForm({ kind: props.site.decoy_kind || 'html', html: props.site.decoy_html || '<h1>Scheduled maintenance</h1>\n<p>This page is being updated. Please check back later.</p>', origin_path: props.site.decoy_origin_path || '', title: props.site.decoy_title || '', acknowledge: !!props.site.decoy_ack_at })
const proxy = useForm({ origin_url: props.site.origin_url || '', shell_mode: props.site.shell_mode || 'auto', shell_ref: props.site.shell_ref || '', shell_template: props.site.shell_template || '' })
const hostForm = useForm({ hostname: '' })
const alertForm = useForm({ email: props.gates.alerts?.email || '', whatsapp: props.gates.alerts?.whatsapp || '', kinds: props.gates.alerts?.kinds || [] })
const alertKinds = [
    ['lockout', 'A device is locked out'], ['new_device', 'A new device passes the lock'], ['duress', 'Duress code used (always on)'], ['panic', 'Panic switch (always on)'],
    ['lock_spike', 'Spike of failed lock attempts'], ['face_spend', 'Face checks near the monthly cap'], ['face_spoof', 'Face spoof attempt'], ['recovery_used', 'Recovery code used'], ['blocks', 'Daily block summary'],
]
const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const copied = ref('')
async function copy(text) {
    try { await navigator.clipboard.writeText(text); copied.value = text; setTimeout(() => { copied.value = '' }, 1500) } catch { /* clipboard blocked */ }
}
const origin = computed(() => (props.gates.hostnames?.find((h) => h.verified_at)?.hostname ? `https://${props.gates.hostnames.find((h) => h.verified_at).hostname}` : 'https://your-site'))
const removeDecoy = () => router.put(`${base}/decoy`, { kind: null }, opts)
const del = (url, message) => { if (confirm(message)) router.delete(url, opts) }
</script>
<template>
    <AppShell>
        <p class="kicker">Site</p>
        <div class="top">
            <div>
                <h1>{{ site.name }}</h1>
                <p class="lede"><span class="pill" :class="site.panic_locked_at ? 'bad' : 'ok'">{{ site.panic_locked_at ? 'Panic on' : 'Protected' }}</span> <span class="muted small">Fail {{ site.fail_mode }} · version {{ site.config_version }}</span></p>
            </div>
            <form class="row" @submit.prevent="panic.post(`${base}/panic`, opts)">
                <select v-if="!site.panic_locked_at && has('decoy')" v-model="panic.mode" aria-label="Panic mode"><option value="block">Block everyone</option><option value="decoy">Show decoy</option></select>
                <button class="btn danger" type="submit"><Icon name="Siren" :size="16" /> {{ site.panic_locked_at ? 'Turn panic off' : 'Panic' }}</button>
            </form>
        </div>
        <p v-if="page.props.flash.secret" class="flash">Secret, shown once: <code class="secret">{{ page.props.flash.secret }}</code> key id {{ page.props.flash.key_id }}</p>

        <nav class="tabs" role="tablist" aria-label="Site sections">
            <button v-for="t in tabs" :key="t.id" class="tab" :class="{ on: tab === t.id }" role="tab" :aria-selected="tab === t.id" type="button" @click="go(t.id)"><Icon :name="t.icon" :size="15" /> {{ t.label }}</button>
        </nav>

        <!-- Overview -->
        <div v-show="tab === 'overview'">
            <section class="grid">
                <article class="card tint-pine"><p class="stat-label"><Icon name="Activity" :size="16" /> This month</p><div class="stat"><StatValue :value="usage.used" /></div><p class="muted small">of {{ usage.limit.toLocaleString() }} decisions</p></article>
                <article class="card"><p class="stat-label"><Icon name="KeyRound" :size="16" /> Locks</p><div class="stat">{{ gates.locks.length }}</div><p class="muted small">{{ gates.devices.filter((d) => d.status === 'trusted').length }} trusted devices</p></article>
                <article class="card"><p class="stat-label"><Icon name="Link2" :size="16" /> Live links</p><div class="stat">{{ gates.links.filter((l) => new Date(l.expires_at) > new Date() && l.uses < l.max_uses).length }}</div><p class="muted small">one-time access</p></article>
                <article class="card"><p class="stat-label"><Icon name="Globe" :size="16" /> Hostnames</p><div class="stat">{{ gates.hostnames.filter((h) => h.verified_at).length }}</div><p class="muted small">verified for proxy</p></article>
            </section>
            <div class="split" style="margin-top: 16px">
                <form class="card stack" @submit.prevent="settings.put(base, opts)">
                    <h2 class="row"><Icon name="Palette" /> Look and copy</h2>
                    <label>Name <input v-model="settings.name"></label>
                    <label>Fail mode <select v-model="settings.fail_mode"><option value="open">open: allow if the API is unreachable</option><option value="closed">closed: block if unreachable</option></select></label>
                    <div class="grid-2">
                        <label>Path prefix <input v-model="settings.ui_prefix"></label>
                        <label>Cookie name <input v-model="settings.cookie_name"></label>
                        <label>Class prefix <input v-model="settings.class_prefix"></label>
                        <label>Accent token <input v-model="settings.theme.accent" placeholder="var(--primary)"></label>
                    </div>
                    <label>Card classes (use my classes) <input v-model="settings.ui_classes.card" placeholder="card shadow"></label>
                    <label>Block title <input v-model="settings.messages['block.title']"></label>
                    <label>Block body <textarea v-model="settings.messages['block.body']" rows="3"></textarea></label>
                    <p v-for="(error, key) in settings.errors" :key="key" class="error">{{ error }}</p>
                    <button class="btn primary" type="submit" :disabled="settings.processing">Save</button>
                </form>
                <div>
                    <div class="preview" v-html="preview"></div>
                    <p class="muted small">Visitor pages are white-label: they inherit your site's fonts and colours and never show our name.</p>
                </div>
            </div>
            <section class="card" style="margin-top: 16px">
                <div class="row between"><h2 class="row"><Icon name="KeyRound" /> API keys</h2><button class="btn" @click="keyForm.post(`${base}/keys`, opts)"><Icon name="Plus" :size="16" /> Create secret key</button></div>
                <div class="table-wrap"><table>
                    <tbody>
                        <tr v-for="key in keys" :key="key.id">
                            <td><code>{{ key.key_id }}</code></td>
                            <td><span class="pill" :class="key.revoked_at ? 'bad' : 'ok'">{{ key.revoked_at ? 'revoked' : 'active' }}</span></td>
                            <td class="row">
                                <button v-if="!key.revoked_at" class="btn secondary sm" @click="keyForm.post(`${base}/keys/${key.id}/rotate`, opts)">Rotate</button>
                                <button v-if="!key.revoked_at" class="btn ghost sm" @click="keyForm.post(`${base}/keys/${key.id}/revoke`, opts)">Revoke</button>
                            </td>
                        </tr>
                    </tbody>
                </table></div>
            </section>
        </div>

        <!-- Rules -->
        <div v-show="tab === 'rules'" class="stack">
            <section class="card">
                <h2 class="row"><Icon name="Shield" /> Rules</h2>
                <form class="row" @submit.prevent="rule.post(`${base}/rules`, opts)">
                    <select v-model="rule.template" aria-label="Rule template">
                        <option value="ai">Block AI crawlers</option><option value="scrapers">Block scrapers</option><option value="login">Protect login</option>
                        <option value="search_rate">Rate limit search</option><option value="site_rate">Site rate limit</option><option value="">Custom</option>
                    </select>
                    <input v-if="!rule.template" v-model="rule.values" placeholder="One IP, CIDR, or country per line">
                    <button class="btn" type="submit"><Icon name="Plus" :size="16" /> Add</button>
                </form>
                <div class="grid-2" style="margin-top: 12px">
                    <form class="stack" @submit.prevent="gateRule.post(`${base}/gate-rules`, opts)">
                        <h3>Captcha or allow-only</h3>
                        <label>Type <select v-model="gateRule.type"><option value="captcha">Captcha (proof of work, no puzzles for most people)</option><option value="allow_only">Allow only listed IPs / countries</option></select></label>
                        <label>Path <input v-model="gateRule.scope" placeholder="/login or /admin/*"></label>
                        <template v-if="gateRule.type === 'allow_only'">
                            <label>IPs, CIDRs or country codes <textarea v-model="gateRule.values" rows="2" placeholder="102.89.0.0/16&#10;NG"></textarea></label>
                            <label>Everyone else <select v-model="gateRule.action"><option value="block">Block</option><option value="decoy" :disabled="!has('decoy')">See decoy</option></select></label>
                        </template>
                        <button class="btn secondary" type="submit">Add rule</button>
                    </form>
                    <form class="stack" @submit.prevent="windowForm.post(`${base}/time-windows`, opts)">
                        <h3>Open hours</h3>
                        <label>Path <input v-model="windowForm.scope"></label>
                        <div class="chips"><label v-for="(d, i) in dayNames" :key="d" class="chip check"><input v-model="windowForm.days" type="checkbox" :value="i + 1"> {{ d }}</label></div>
                        <div class="grid-2"><label>From <input v-model="windowForm.start" type="time"></label><label>To <input v-model="windowForm.end" type="time"></label></div>
                        <p class="muted small">Outside these hours ({{ site.timezone || 'Africa/Lagos' }}) visitors are blocked{{ has('decoy') ? ' or see the decoy' : '' }}.</p>
                        <select v-model="windowForm.action" aria-label="Outside hours"><option value="block">Block</option><option value="decoy" :disabled="!has('decoy')">Decoy</option></select>
                        <button class="btn secondary" type="submit">Add window</button>
                    </form>
                </div>
                <p v-for="(error, key) in { ...gateRule.errors, ...windowForm.errors }" :key="key" class="error">{{ error }}</p>
            </section>
            <section class="card">
                <EmptyState v-if="!rules.length" title="No rules yet" body="Start with a template above." icon="Shield" />
                <div v-else class="table-wrap"><table>
                    <thead><tr><th>Name</th><th>Type</th><th>Path</th><th>Action</th><th></th></tr></thead>
                    <tbody>
                        <tr v-for="item in rules" :key="item.id">
                            <td>{{ item.name }}</td><td><span class="pill">{{ item.type }}</span></td><td><code>{{ item.scope }}</code></td>
                            <td><span class="pill" :class="item.action">{{ item.action }}</span></td>
                            <td><Link :href="`${base}/rules/${item.id}`" method="delete" as="button" class="btn ghost sm" preserve-scroll>Remove</Link></td>
                        </tr>
                    </tbody>
                </table></div>
            </section>
        </div>

        <!-- Access: links and devices -->
        <div v-show="tab === 'access'" class="stack">
            <section class="card">
                <h2 class="row"><Icon name="Link2" /> One-time links</h2>
                <p class="muted">Give someone access without an account. The link works for a set number of visits, then dies. {{ planNote('links', 'Starter') }}</p>
                <div v-if="flash_once.link" class="flash"><p>Copy this link now. It is shown once.</p><code class="secret">{{ origin }}{{ flash_once.link }}</code><button class="btn sm" type="button" @click="copy(origin + flash_once.link)"><Icon name="Copy" :size="14" /> {{ copied ? 'Copied' : 'Copy' }}</button></div>
                <form class="row" @submit.prevent="linkForm.post(`${base}/links`, opts)">
                    <input v-model="linkForm.label" placeholder="Label, e.g. Auditor" aria-label="Label">
                    <input v-model="linkForm.scope" placeholder="site or /reports/*" aria-label="Path">
                    <label class="row small">Uses <input v-model.number="linkForm.max_uses" type="number" min="1" max="100" style="width: 80px"></label>
                    <label class="row small">Hours <input v-model.number="linkForm.hours" type="number" min="1" max="720" style="width: 90px"></label>
                    <button class="btn" type="submit" :disabled="!has('links')">Create link</button>
                </form>
                <div v-if="gates.links.length" class="table-wrap"><table>
                    <thead><tr><th>Label</th><th>Path</th><th>Used</th><th>Expires</th><th></th></tr></thead>
                    <tbody><tr v-for="l in gates.links" :key="l.id">
                        <td>{{ l.label || '—' }}</td><td><code>{{ l.scope }}</code></td><td>{{ l.uses }} / {{ l.max_uses }}</td><td class="small">{{ l.expires_at }}</td>
                        <td><button v-if="new Date(l.expires_at) > new Date()" class="btn ghost sm" @click="router.post(`${base}/links/${l.id}/revoke`, {}, opts)">Revoke</button></td>
                    </tr></tbody>
                </table></div>
            </section>
            <section class="card">
                <h2 class="row"><Icon name="Smartphone" /> Devices</h2>
                <p class="muted">Devices that passed a lock or face gate. Trusted devices skip the lockout counter but still need codes.</p>
                <EmptyState v-if="!gates.devices.length" title="No devices yet" body="Devices appear after their first successful unlock." icon="Smartphone" />
                <div v-else class="table-wrap"><table>
                    <tbody><tr v-for="d in gates.devices" :key="d.id">
                        <td>{{ d.label || 'Unnamed device' }}</td><td><span class="pill" :class="d.status === 'trusted' ? 'ok' : d.status === 'revoked' ? 'bad' : 'warn'">{{ d.status }}</span></td>
                        <td class="small muted">{{ d.source }} · last seen {{ d.last_seen_at || 'never' }}</td>
                        <td class="row">
                            <button v-if="d.status !== 'trusted'" class="btn secondary sm" @click="router.patch(`${base}/devices/${d.id}`, { status: 'trusted' }, opts)">Trust</button>
                            <button v-if="d.status !== 'revoked'" class="btn ghost sm" @click="router.patch(`${base}/devices/${d.id}`, { status: 'revoked' }, opts)">Revoke</button>
                        </td>
                    </tr></tbody>
                </table></div>
            </section>
        </div>

        <!-- Lock -->
        <div v-show="tab === 'lock'" class="stack">
            <section v-if="flash_once.enrol && flash_once.enrol.length" class="card tint-gold">
                <h2 class="row"><Icon name="QrCode" /> Scan these now</h2>
                <p class="muted">Each key goes into a <strong>different person's</strong> authenticator app. These codes are shown once and are never stored in readable form.</p>
                <div class="grid">
                    <article v-for="k in flash_once.enrol" :key="k.position" class="card">
                        <p class="stat-label">Box {{ k.position }} · {{ k.label }}</p>
                        <div class="qr" v-html="k.qr"></div>
                        <code class="secret">{{ k.secret }}</code>
                        <details><summary class="small">Recovery codes</summary><code v-for="c in k.recovery" :key="c" class="secret">{{ c }}</code></details>
                    </article>
                </div>
            </section>
            <section class="card">
                <h2 class="row"><Icon name="KeyRound" /> Multi-key lock</h2>
                <p class="muted">A path only opens when every box holds a fresh code from a different person's authenticator, entered twice. Wrong codes never say which box failed. {{ planNote('lock', 'Pro') }}</p>
                <form class="stack" @submit.prevent="lockForm.post(`${base}/locks`, opts)">
                    <div class="grid-2">
                        <label>Path <input v-model="lockForm.scope"></label>
                        <label>Boxes <input v-model.number="lockForm.boxes" type="number" :min="minBoxes" max="6"></label>
                        <label>Window (seconds) <input v-model.number="lockForm.window_seconds" type="number" min="30" max="300"></label>
                        <label>Duress code (optional) <input v-model="lockForm.duress" type="password" autocomplete="new-password" placeholder="Opens a harmless view and alerts you"></label>
                    </div>
                    <div class="chips"><input v-for="i in lockForm.boxes" :key="i" v-model="lockForm.labels[i - 1]" :placeholder="`Holder ${i}`" :aria-label="`Holder ${i}`" style="max-width: 160px"></div>
                    <p v-for="(error, key) in lockForm.errors" :key="key" class="error">{{ error }}</p>
                    <button class="btn primary" type="submit" :disabled="!has('lock') || lockForm.processing">Create lock</button>
                </form>
            </section>
            <section v-for="lock in gates.locks" :key="lock.id" class="card">
                <div class="row between">
                    <h3 class="row"><Icon name="Lock" :size="16" /> <code>{{ lock.scope }}</code> <span class="pill">{{ lock.min_boxes }} boxes</span> <span v-if="lock.has_duress" class="pill warn">duress set</span></h3>
                    <button class="btn ghost sm" @click="del(`${base}/locks/${lock.id}`, 'Remove this lock? Its keys stop working immediately.')"><Icon name="Trash2" :size="14" /> Remove</button>
                </div>
                <div class="table-wrap"><table><tbody>
                    <tr v-for="k in lock.keys" :key="k.id"><td>Box {{ k.position }}</td><td>{{ k.owner_label }}</td><td class="small muted">{{ k.recovery_left }} recovery codes left</td>
                        <td><button class="btn secondary sm" @click="router.post(`${base}/lock-keys/${k.id}/reenrol`, {}, opts)">Re-enrol</button></td></tr>
                </tbody></table></div>
            </section>
        </div>

        <!-- Face -->
        <div v-show="tab === 'face'" class="stack">
            <section class="card">
                <h2 class="row"><Icon name="ScanFace" /> Face gate</h2>
                <p class="muted">For a short list of enrolled people. Each person gives explicit consent at enrolment. We keep an encrypted numeric template, never a photo, and you can delete it any time. {{ planNote('face', 'Elite') }}</p>
                <div class="grid-2">
                    <form class="stack" @submit.prevent="faceRule.post(`${base}/face/rules`, opts)">
                        <label>Protect path <input v-model="faceRule.scope"></label>
                        <button class="btn secondary" type="submit" :disabled="!has('face')">Add face gate</button>
                    </form>
                    <form class="stack" @submit.prevent="faceInvite.post(`${base}/face/invites`, opts)">
                        <label>Person's name <input v-model="faceInvite.display_name"></label>
                        <label>Contact (optional) <input v-model="faceInvite.contact"></label>
                        <button class="btn primary" type="submit" :disabled="!has('face')"><Icon name="UserPlus" :size="16" /> Create invite</button>
                    </form>
                </div>
                <p v-for="(error, key) in faceInvite.errors" :key="key" class="error">{{ error }}</p>
                <div v-if="flash_once.invite" class="flash"><p>Send this privately. It works once, for 3 days.</p><code class="secret">{{ origin }}{{ flash_once.invite }}</code><button class="btn sm" type="button" @click="copy(origin + flash_once.invite)"><Icon name="Copy" :size="14" /> Copy</button></div>
            </section>
            <section class="card">
                <EmptyState v-if="!gates.faces.length" title="Nobody enrolled" body="Invite a person above. They enrol from their own phone." icon="ScanFace" />
                <div v-else class="table-wrap"><table><tbody>
                    <tr v-for="f in gates.faces" :key="f.id"><td>{{ f.display_name }}</td><td><span class="pill" :class="f.status === 'active' ? 'ok' : 'warn'">{{ f.status }}</span></td><td class="small muted">{{ f.consent_at ? 'consented ' + f.consent_at : 'not enrolled yet' }}</td>
                        <td class="row"><a class="btn secondary sm" :href="`${base}/face/${f.id}/export`"><Icon name="Download" :size="14" /> Export</a><button class="btn ghost sm" @click="del(`${base}/face/${f.id}`, 'Delete this person and all their face data?')">Delete</button></td></tr>
                </tbody></table></div>
            </section>
        </div>

        <!-- Decoy -->
        <div v-show="tab === 'decoy'" class="stack">
            <form class="card stack" @submit.prevent="decoy.put(`${base}/decoy`, opts)">
                <h2 class="row"><Icon name="EyeOff" /> Decoy page</h2>
                <p class="muted">Instead of a block, show a calm, harmless page so attackers think there is nothing here. {{ planNote('decoy', 'Starter') }}</p>
                <div class="warnbox small">Search engines never get the decoy: they get a plain block so your site is not penalised for cloaking. Decoys cannot contain forms, scripts, login prompts or other brands.</div>
                <label>Source <select v-model="decoy.kind"><option value="html">Simple HTML I write here</option><option value="origin_path">A page on my own site</option></select></label>
                <label v-if="decoy.kind === 'html'">HTML <textarea v-model="decoy.html" rows="6" spellcheck="false"></textarea></label>
                <label v-else>Path on your site <input v-model="decoy.origin_path" placeholder="/maintenance"></label>
                <label>Title <input v-model="decoy.title" placeholder="Maintenance"></label>
                <label class="check"><input v-model="decoy.acknowledge" type="checkbox"> I understand decoys must be harmless and are hidden from search engines.</label>
                <p v-for="(error, key) in decoy.errors" :key="key" class="error">{{ error }}</p>
                <div class="row"><button class="btn primary" type="submit" :disabled="!has('decoy')">Save decoy</button><button v-if="site.decoy_kind" class="btn ghost" type="button" @click="removeDecoy">Turn off</button></div>
            </form>
        </div>

        <!-- Proxy -->
        <div v-show="tab === 'proxy'" class="stack">
            <form class="card stack" @submit.prevent="proxy.put(`${base}/proxy`, opts)">
                <h2 class="row"><Icon name="Globe" /> Proxy mode</h2>
                <p class="muted">No code changes: point a hostname at our edge and we sit in front of your origin. {{ planNote('proxy', 'Pro') }}</p>
                <label>Origin URL <input v-model="proxy.origin_url" placeholder="https://origin.example.com"></label>
                <label>Challenge page look <select v-model="proxy.shell_mode"><option value="auto">Copy my homepage's look automatically</option><option value="url">Use a page on my site as the frame</option><option value="template">Paste my own template</option></select></label>
                <label v-if="proxy.shell_mode === 'url'">Frame page path <input v-model="proxy.shell_ref" placeholder="/blank"></label>
                <label v-if="proxy.shell_mode === 'template'">Template (must contain &lt;!--slot--&gt;) <textarea v-model="proxy.shell_template" rows="5" spellcheck="false"></textarea></label>
                <p v-for="(error, key) in proxy.errors" :key="key" class="error">{{ error }}</p>
                <button class="btn primary" type="submit" :disabled="!has('proxy')">Save</button>
            </form>
            <section class="card stack">
                <h2 class="row"><Icon name="Server" /> Hostnames</h2>
                <form class="row" @submit.prevent="hostForm.post(`${base}/hostnames`, { ...opts, onSuccess: () => hostForm.reset() })">
                    <input v-model="hostForm.hostname" placeholder="shop.example.com" aria-label="Hostname">
                    <button class="btn" type="submit" :disabled="!has('proxy')"><Icon name="Plus" :size="16" /> Add</button>
                </form>
                <p v-for="(error, key) in hostForm.errors" :key="key" class="error">{{ error }}</p>
                <article v-for="h in gates.hostnames" :key="h.id" class="card">
                    <div class="row between"><strong>{{ h.hostname }}</strong><span class="pill" :class="h.verified_at ? 'ok' : 'warn'">{{ h.verified_at ? 'verified' : 'waiting for DNS' }}</span></div>
                    <p class="small muted">Add these records at your DNS provider. On Cloudflare keep the CNAME <strong>DNS only</strong> (grey cloud).</p>
                    <div class="table-wrap"><table><tbody>
                        <tr><td>TXT</td><td><code>{{ h.txt_name }}</code></td><td><code class="secret">{{ h.txt_value }}</code></td></tr>
                        <tr><td>CNAME</td><td><code>{{ h.hostname }}</code></td><td><code class="secret">{{ gates.edge_cname || 'edge.your-domain' }}</code></td></tr>
                    </tbody></table></div>
                    <div class="row"><button class="btn secondary sm" @click="router.post(`${base}/hostnames/${h.id}/verify`, {}, opts)">Verify now</button><button class="btn ghost sm" @click="del(`${base}/hostnames/${h.id}`, 'Remove this hostname?')">Remove</button></div>
                </article>
            </section>
        </div>

        <!-- Alerts -->
        <div v-show="tab === 'alerts'">
            <form class="card stack" @submit.prevent="alertForm.put(`${base}/alerts`, opts)">
                <h2 class="row"><Icon name="Bell" /> Alerts</h2>
                <div class="grid-2">
                    <label>Email <input v-model="alertForm.email" type="email" placeholder="Account owner by default"></label>
                    <label>WhatsApp number <input v-model="alertForm.whatsapp" placeholder="+234…" :disabled="!has('whatsapp')"></label>
                </div>
                <p class="muted small">{{ planNote('whatsapp', 'Pro') }} Alerts are batched, at most one message every few minutes, except duress and panic.</p>
                <div class="grid-2"><label v-for="[k, text] in alertKinds" :key="k" class="check"><input v-model="alertForm.kinds" type="checkbox" :value="k"> {{ text }}</label></div>
                <p v-for="(error, key) in alertForm.errors" :key="key" class="error">{{ error }}</p>
                <button class="btn primary" type="submit">Save alerts</button>
            </form>
        </div>

        <!-- Install -->
        <section v-show="tab === 'install'" class="card stack">
            <h2 class="row"><Icon name="BookOpen" /> Install</h2>
            <p class="muted">{{ snippets.note }}</p>
            <h3>Express</h3><pre>{{ snippets.express }}</pre>
            <h3>Laravel</h3><pre>{{ snippets.laravel }}</pre>
            <h3>Next.js</h3><pre>{{ snippets.next }}</pre>
            <h3>Snippet</h3><pre>{{ snippets.snippet }}</pre>
        </section>
    </AppShell>
</template>
