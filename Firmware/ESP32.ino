#include "HX711.h"

const int LOADCELL_DOUT_PIN_1 = 7;
const int LOADCELL_SCK_PIN_1 = 6;
const int LOADCELL_DOUT_PIN_2 = 21;
const int LOADCELL_SCK_PIN_2 = 20;
const int LOADCELL_DOUT_PIN_3 = 9;
const int LOADCELL_SCK_PIN_3 = 10;

HX711 scale1;
HX711 scale2;
HX711 scale3;

float pressure1;
float pressure2;
float pressure3;

void setup() {
  pinMode(LOADCELL_DOUT_PIN_1, INPUT);
  pinMode(LOADCELL_SCK_PIN_1,OUTPUT);

  pinMode(LOADCELL_DOUT_PIN_2, INPUT);
  pinMode(LOADCELL_SCK_PIN_2,OUTPUT);

  pinMode(LOADCELL_DOUT_PIN_3, INPUT);
  pinMode(LOADCELL_SCK_PIN_3,OUTPUT);

  Serial.begin(250000);

  scale1.begin(LOADCELL_DOUT_PIN_1, LOADCELL_SCK_PIN_1);
  scale2.begin(LOADCELL_DOUT_PIN_2, LOADCELL_SCK_PIN_2);
  scale3.begin(LOADCELL_DOUT_PIN_3, LOADCELL_SCK_PIN_3);
  scale1.set_gain(64);
  scale2.set_gain(64);
  scale3.set_gain(64);
  Serial.println("Setup complete");
}


void loop() {
    pressure1 = scale1.read();
    pressure2 = scale2.read();
    pressure3 = scale3.read();
    Serial.print(pressure1);
    Serial.print(",");
    Serial.print(pressure2);
    Serial.print(",");
    Serial.println(pressure3);
}
