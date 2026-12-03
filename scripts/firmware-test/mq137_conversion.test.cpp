#include "../../firmware/manoktek_esp32/mq137_conversion.h"
#include <assert.h>

using namespace mq137;
constexpr Config sample = {5, 2, 10, 10, 100, -2, true}; // Synthetic fixture, NOT calibration.
static_assert(validCircuit(sample) && validCalibration(sample), "Known fixture is configured");
static_assert(resistance(5, 2.5f, 10) == 10, "Equal sensor/load resistances split voltage equally");
static_assert(resistance(5, 1, 10) == 40, "Use load voltage, not ADC counts");
static_assert(concentrationStatus(4.99f) == Status::BelowDetection, "No exact measurement below 5 ppm");
static_assert(concentrationStatus(5) == Status::Ready, "Detection range starts at 5");
static_assert(concentrationStatus(500) == Status::Ready, "Detection range includes 500");
static_assert(concentrationStatus(500.01f) == Status::OverRange, "Never clamp high gas into a lower value");
static_assert(concentrationStatus(INFINITY) == Status::OverRange, "Curve overflow still signals over-range");
static_assert(concentrationStatus(NAN) == Status::ConfigError, "Invalid conversion is not low");
static_assert(rawTrend(141, 140) == Trend::Steady, "Small ADC noise stays steady");
static_assert(rawTrend(146, 140) == Trend::Rising, "Above deadband is rising");
static_assert(rawTrend(134, 140) == Trend::Falling, "Below deadband is falling");
static_assert(rawTrend(0, 140) == Trend::Unknown, "Disconnected input is not falling NH3");
static_assert(rawTrend(140, -1) == Trend::Unknown, "No trend across a missing sample");

extern "C" int runMqConversionTests() {
  auto r = convert(1.25f, sample); // AO=2.5, Rs=R0, ppm=A.
  assert(r.status == Status::Ready && fabsf(r.ppm - 100) < .001f);
  r = convert(.5f, sample); // AO=1, Rs/R0=4, ppm=100/16.
  assert(r.status == Status::Ready && fabsf(r.ppm - 6.25f) < .001f);
  r = convert(.3f, sample);
  assert(r.status == Status::BelowDetection);
  r = convert(2, sample);
  assert(r.status == Status::OverRange && r.ppm > 500);
  assert(convert(0, sample).status == Status::VoltageError);
  assert(convert(3.2f, sample).status == Status::VoltageError);
  assert(convert(2.5f, sample).status == Status::VoltageError); // AO equals supply.
  Config c = sample;
  c.calibrationConfirmed = false;
  assert(convert(1.25f, c).status == Status::CalibrationRequired);
  c = sample; c.r0Kohm = 0;
  assert(convert(1.25f, c).status == Status::CalibrationRequired);
  c = sample; c.loadKohm = -1;
  assert(convert(1.25f, c).status == Status::ConfigError);
  c = sample; c.curveA = INFINITY;
  assert(convert(1.25f, c).status == Status::CalibrationRequired);
  return 0;
}

int main() { return runMqConversionTests(); }
