<script setup lang="ts">
import GameIcon from './GameIcon.vue'
</script>

<template>
  <summary class="game-summary">
    <span class="game-summary-icon"><GameIcon name="chevron-right" /></span>
    <span><slot /></span>
  </summary>
</template>

<style scoped>
.game-summary {
  display: flex;
  align-items: center;
  gap: var(--button-content-gap);
  width: fit-content;
  padding-bottom: var(--button-tiny-shadow-offset);
  cursor: pointer;
  list-style: none;
}

.game-summary::-webkit-details-marker {
  display: none;
}

.game-summary-icon {
  box-sizing: border-box;
  display: grid;
  flex: none;
  place-items: center;
  width: var(--button-tiny-height);
  height: var(--button-tiny-height);
  color: var(--button-text-color);
  border: var(--button-tiny-border) solid var(--button-border-color);
  border-radius: 50%;
  background: var(--button-fill-color);
  box-shadow: var(--button-tiny-shadow-offset) var(--button-tiny-shadow-offset) 0 var(--button-shadow-color);
  --button-icon-size: var(--button-tiny-icon-size);
}

.game-summary:is(:hover, :focus-visible) .game-summary-icon {
  color: var(--button-hover-text-color);
  border-color: var(--button-hover-border-color);
  background: var(--button-hover-fill-color);
}

.game-summary:active .game-summary-icon {
  box-shadow: none;
  transform: translateY(var(--button-tiny-shadow-offset));
}

details[open] > .game-summary .game-icon {
  transform: rotate(90deg);
}
</style>
