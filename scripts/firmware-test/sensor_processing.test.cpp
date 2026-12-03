#include "../../firmware/manoktek_esp32/sensor_processing.h"
#include "../../firmware/manoktek_esp32/ammonia_control.h"
#include <limits>
using namespace sensor_processing;
using namespace ammonia_control;

static_assert(validDht(-40, 0) && validDht(80, 100), "Physical endpoints are valid");
static_assert(!validDht(81, 50) && !validDht(20, 101), "Reject impossible DHT readings");
static_assert(!validDht(std::numeric_limits<float>::quiet_NaN(), 50), "Reject failed temperature");
static_assert(!validDht(20, std::numeric_limits<float>::infinity()), "Reject invalid humidity");
static_assert(!usableGasAdc(0) && !usableGasAdc(4095), "ADC rails are unavailable, not low/high estimates");
static_assert(usableGasAdc(70) && usableGasAdc(112), "Preserve reference test inputs");
static_assert(usableGasBatch(8, 10) && usableGasBatch(10, 10), "Tolerate at most two railed samples");
static_assert(!usableGasBatch(7, 10) && !usableGasBatch(0, 10), "Reject sustained input faults");
static_assert(!usableGasBatch(0, 0) && !usableGasBatch(11, 10), "Reject impossible batches");
static_assert(!usableGasBatch(0, 10) && usableGasAdc((0 + 4095) / 2), "A rail average is not proof of a working sensor");
static_assert(validGasCircuit(5, 2, 10), "Default circuit is usable");
static_assert(!validGasCircuit(5, 0, 10) && !validGasCircuit(5, 2, -1), "Reject invalid circuit settings");
static_assert(!validGasCircuit(5, 2, std::numeric_limits<float>::infinity()), "Reject infinite circuit settings");
static_assert(usableGasVoltage(0.04f, 5), "Low nonzero AO must not hit an arbitrary 50mV cutoff");
static_assert(!usableGasVoltage(0, 5) && !usableGasVoltage(5, 5), "Resistance conversion requires non-rail voltage");
static_assert(!isDark(1500, false, 1500, 100, true), "Exact threshold stays lit");
static_assert(isDark(1501, false, 1500, 100, true), "Crossing threshold enters dark");
static_assert(isDark(1499, true, 1500, 100, true), "Noise cannot toggle bulb back off");
static_assert(!isDark(1400, true, 1500, 100, true), "Release at dead-band boundary");
static_assert(isDark(1499, false, 1500, 100, false), "Support inverted LDR wiring");
static_assert(isDark(1501, true, 1500, 100, false), "Inverted wiring also has hysteresis");
static_assert(!isDark(1600, true, 1500, 100, false), "Inverted release boundary");
