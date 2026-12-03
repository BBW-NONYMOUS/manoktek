#include "../../firmware/manoktek_esp32/ammonia_control.h"
#include <limits>

using namespace ammonia_control;

static_assert(classify(0) == Level::Low, "Zero ammonia is low");
static_assert(classify(15) == Level::Low, "Low upper integer boundary");
static_assert(classify(15.01f) == Level::Moderate, "Moderate starts immediately above 15");
static_assert(classify(15.9f) == Level::Moderate, "No fractional gap below 16");
static_assert(classify(24.99f) == Level::Moderate, "Below 25 is not high");
static_assert(classify(25) == Level::High, "Fan threshold includes 25");
static_assert(classify(30) == Level::High, "30 ppm is high");
static_assert(classify(100) == Level::High, "Calibrated values are not capped at 30");
static_assert(classify(-1) == Level::Unknown, "Negative readings are invalid");
static_assert(classify(std::numeric_limits<float>::quiet_NaN()) == Level::Unknown, "Failed readings are unknown");
static_assert(classify(std::numeric_limits<float>::infinity()) == Level::Unknown, "Infinite readings are unknown");
static_assert(!fanDemand(false, gasDemand(classify(0), true)), "Low clears earlier gas demand");
static_assert(!fanDemand(false, gasDemand(classify(24), true)), "Moderate clears earlier gas demand");
static_assert(fanDemand(false, gasDemand(classify(25), false)), "High starts the fan");
static_assert(fanDemand(true, gasDemand(classify(0), false)), "Heat independently starts the fan");
static_assert(gasDemand(Level::Unknown, true), "Failure cannot clear a high gas demand");
static_assert(!gasDemand(Level::Unknown, false), "Failure preserves previous low gas demand");
