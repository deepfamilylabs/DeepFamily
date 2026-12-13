pragma circom 2.2.3;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

// Inputs are already bounded by IdentityCommitmentCore. Zero means unknown.
// Use the proleptic Gregorian calendar, with 1 BCE mapped to astronomical year 0.
template PartialDate() {
    signal input year;
    signal input month;
    signal input day;
    signal input bc;

    component unknown = IsZero();
    unknown.in <== year;
    // Leap years are symmetric around year zero. Unknown years allow February 29.
    signal magnitude <== year - bc * (1 - unknown.out);
    signal centuries;
    signal remainder;
    centuries <-- magnitude \ 100;
    remainder <-- magnitude % 100;
    magnitude === 100 * centuries + remainder;
    component hundredBits = Num2Bits(10);
    hundredBits.in <== centuries;
    component yearBits = Num2Bits(7);
    yearBits.in <== remainder;
    component bounded = LessThan(7);
    bounded.in[0] <== remainder;
    bounded.in[1] <== 100;
    bounded.out === 1;

    component multiple4 = IsZero();
    multiple4.in <== yearBits.out[0] + yearBits.out[1];
    component century = IsZero();
    century.in <== remainder;
    component fourthCentury = IsZero();
    fourthCentury.in <== hundredBits.out[0] + hundredBits.out[1];
    signal leap <== multiple4.out - century.out * (1 - fourthCentury.out);

    component february = IsEqual();
    february.in[0] <== month;
    february.in[1] <== 2;
    var shortMonths[4] = [4, 6, 9, 11];
    component short[4];
    var limit = 31;
    for (var i = 0; i < 4; i++) {
        short[i] = IsEqual();
        short[i].in[0] <== month;
        short[i].in[1] <== shortMonths[i];
        limit -= short[i].out;
    }
    component valid = LessEqThan(5);
    valid.in[0] <== day;
    valid.in[1] <== limit - february.out * (3 - leap);
    valid.out === 1;
}
