#include "../../firmware/manoktek_esp32/relay_control.h"
using namespace relay_control;

constexpr Override automatic;
constexpr Override fanOff(true, false, 1000);
constexpr Override bulbOn(true, true, 2000);
static_assert(!automatic.manual(0), "Boot starts in automatic mode");
static_assert(automatic.output(true, 0) && !automatic.output(false, 0), "Automatic mode follows sensors");
static_assert(!fanOff.output(true, 2000), "Manual OFF wins over automatic ON");
static_assert(bulbOn.output(false, 3000), "Manual ON wins over automatic OFF");
static_assert(fanOff.manual(1000 + OVERRIDE_MS - 1), "Override lasts the full 30 minutes");
static_assert(!fanOff.manual(1000 + OVERRIDE_MS), "Override expires exactly at its deadline");
static_assert(fanOff.output(true, 1000 + OVERRIDE_MS), "Expiry restores the current sensor decision");
static_assert(!bulbOn.output(false, 2000 + OVERRIDE_MS), "Expiry can also turn an output off");
static_assert(!fanOff.manual(1000 + OVERRIDE_MS) && bulbOn.manual(1000 + OVERRIDE_MS), "Relays expire independently");
constexpr Override nearWrap(true, true, UINT32_MAX - 1000);
static_assert(nearWrap.manual(999), "Override survives millis rollover");
static_assert(!nearWrap.manual(OVERRIDE_MS - 1001), "Expiry also works across rollover");
static_assert(!Override().manual(2000), "Returning to auto clears the override immediately");
