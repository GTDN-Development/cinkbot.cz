<script lang="ts">
  import EmailChallenge from "#lib/components/EmailChallenge.svelte";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
</script>

<EmailChallenge mode="verify" {data} {form} />
