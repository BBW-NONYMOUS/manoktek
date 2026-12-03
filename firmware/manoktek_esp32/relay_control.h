#pragma once
#include <stdint.h>

namespace relay_control {
constexpr uint32_t OVERRIDE_MS = 30UL * 60UL * 1000UL;

struct Override {
  bool enabled;
  bool on;
  uint32_t startedAt;

  constexpr Override(bool enabled = false, bool on = false, uint32_t startedAt = 0)
    : enabled(enabled), on(on), startedAt(startedAt) {}

  constexpr bool manual(uint32_t now) const {
    return enabled && static_cast<uint32_t>(now - startedAt) < OVERRIDE_MS;
  }

  constexpr bool output(bool automatic, uint32_t now) const {
    return manual(now) ? on : automatic;
  }
};
}
