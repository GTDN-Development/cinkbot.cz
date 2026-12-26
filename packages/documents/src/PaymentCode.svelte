<script lang="ts">
  let {
    qr,
    placeholder,
    number,
  }: { qr: string | null; placeholder: boolean; number: string | null } = $props();
</script>

{#if qr || placeholder}
  <figure>
    {#if qr}
      <img src={qr} alt="QR platba" />
    {:else}
      <div class="placeholder">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <path d="M14 14h3v3h4m-7 0v4h3m4-8v2m0 4v3" />
        </svg>
        {number ? "Pouze náhled" : "Až po vystavení"}
      </div>
    {/if}
    <figcaption>QR platba</figcaption>
  </figure>
{/if}
