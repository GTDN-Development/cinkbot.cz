<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
  import ThemeSwitcher from "./ThemeSwitcher.svelte";
  import inverse from "@cinkbot/ui/brand/logo-inverse.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  let { children }: { children: Snippet } = $props();
</script>

<main class="grid min-h-dvh md:grid-cols-2">
  <aside class="dark:bg-card relative hidden overflow-hidden bg-plum md:grid md:place-items-center">
    <img src={inverse} alt="Cinkbot" width="144" class="absolute top-12 left-[9%]" />
    <div class="my-28 w-[86%] max-w-[500px]">
      <svg aria-hidden="true" viewBox="0 0 480 365" class="w-full" fill="none">
        <g stroke="#634d6b">
          <circle cx="240" cy="177" r="151" />
          <circle cx="240" cy="177" r="196" stroke-dasharray="3 8" />
        </g>
        <g transform="rotate(-10 230 180)">
          <path d="M111 160 219 71 Q232 61 245 71 L354 160V296H111Z" fill="#856790" />
          <rect x="141" y="46" width="182" height="232" rx="12" fill="white" />
          <image href={symbol} x="159" y="65" width="30" height="28" />
          <path
            d="M260 79H303M161 117H303M161 139H303M161 161H227"
            stroke="#ded7e1"
            stroke-width="8"
            stroke-linecap="round"
          />
          <path d="M111 160 288 249 122 312 Q111 311 111 299Z" fill="#bdaac6" />
          <path d="M354 160 192 245 343 312 Q354 311 354 299Z" fill="#d5c7db" />
          <path
            d="M112 303 220 222 Q232 213 244 222L353 303 Q352 313 342 313 H123 Q113 313 112 303Z"
            fill="#eee7f1"
          />
        </g>
        <g stroke="#f4eaf8" stroke-width="3" stroke-linecap="round">
          <path d="m75 157-20-4m23-12-10-9m319-43 21-7m-26-6 10-15" />
        </g>
        <rect x="259" y="128" width="151" height="46" rx="23" fill="var(--lime)" />
        <path
          d="m277 151 6 6 12-13"
          stroke="var(--plum)"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <text x="304" y="157" fill="var(--plum)" font-size="18" font-weight="650">Zaplaceno</text>
      </svg>
      <p
        class="mt-4 text-center text-[clamp(1.6rem,3vw,2.5rem)] font-semibold tracking-tight text-white"
      >
        Vystavit. Poslat. Cink!
      </p>
    </div>
  </aside>

  <div class="flex min-w-0 flex-col gap-6 px-4 py-5 sm:p-10">
    <div class="flex flex-1 items-center justify-center max-md:flex-col max-md:gap-6">
      <div class="md:hidden"><Brand width={128} /></div>
      {@render children()}
    </div>
    <div class="flex justify-center md:justify-end"><ThemeSwitcher /></div>
  </div>
</main>
