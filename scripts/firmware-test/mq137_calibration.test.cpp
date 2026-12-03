#include "../../firmware/manoktek_esp32/mq137_calibration.h"
#include <assert.h>
using namespace mq137_calibration;

extern "C" int runMqCalibrationTests() {
  // Synthetic relationship ppm=100*(Rs/10)^-2; never applied to real hardware.
  const Point exact[] = {{6.25f,40}, {25,20}, {100,10}};
  auto f = fit(exact, 3);
  assert(f.valid && fabsf(f.r0-40) < .001f && fabsf(f.b+2) < .001f);
  assert(fabsf(f.a-6.25f) < .001f && f.rSquared > .999f && f.maxError < .001f);
  float error;
  assert(check(f, 50, 14.1421356f, error) && error < .001f);
  assert(!check(f, 50, 30, error));
  assert(!check(f, 2, 10, error));
  assert(!check(f, 200, 10, error)); // No holdout extrapolation.
  assert(!fit(exact, 2).valid);
  const Point sameRs[] = {{5,10}, {25,10}, {100,10}};
  const Point risingRs[] = {{5,10}, {25,20}, {100,40}};
  const Point duplicate[] = {{5,40}, {5,30}, {100,10}};
  const Point narrow[] = {{20,30}, {25,20}, {30,10}};
  const Point bad[] = {{5,40}, {25,NAN}, {100,10}};
  assert(!fit(sameRs,3).valid && !fit(risingRs,3).valid);
  assert(!fit(duplicate,3).valid && !fit(narrow,3).valid && !fit(bad,3).valid);
  Capture c;
  assert(!c.start(0) && !c.start(NAN) && !c.start(501));
  assert(c.start(25));
  for (int i=0; i<CAPTURE_SAMPLES-1; ++i) assert(!c.add(20+(i%2)*.01f, 28, 70, true));
  assert(c.active && c.add(20,28,70,true) && !c.active && !c.failed);
  assert(fabsf(c.meanRs-20) < .02f);
  c.start(25); c.add(20,28,70,true);
  assert(!c.add(20,30,70,true) && c.failed && !c.active);
  c.start(25); c.add(20,28,70,true);
  assert(!c.add(20,28,74,true) && c.failed);
  c.start(25); assert(!c.add(20,28,70,false) && c.failed);
  c.start(25);
  for (int i=0; i<CAPTURE_SAMPLES; ++i) c.add(i%2 ? 20 : 30,28,70,true);
  assert(c.failed && !c.active);
  return 0;
}
int main() { return runMqCalibrationTests(); }
