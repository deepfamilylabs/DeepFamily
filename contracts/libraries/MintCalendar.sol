// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev Pure UTC calendar arithmetic shared by mint validation and the calendar harness.
library MintCalendar {
  // Days from 0000-03-01 to the Unix epoch. March starts the year so leap days come last.
  uint256 private constant UNIX_EPOCH_DAY = 719468;

  function allowsCutoff(uint256 timestamp, uint32 cutoff) internal pure returns (bool) {
    return cutoff <= birthCutoffAt(timestamp);
  }

  // Numeric YYYYMMDD bound, matching mintBirthCutoff in the protocol client.
  function birthCutoffAt(uint256 timestamp) internal pure returns (uint256) {
    (uint256 year, uint256 month, uint256 day) = _timestampToDate(timestamp);
    return (year - 18) * 10000 + month * 100 + day;
  }

  // A cycle of four centuries or four years ends with one additional leap day.
  // The start of period n is floor(n * cycleDays / 4). Invert that formula to
  // find the number of whole periods completed at the beginning of this day.
  function _completedPeriods(
    uint256 daysElapsed,
    uint256 cycleDays
  ) private pure returns (uint256) {
    return (4 * daysElapsed + 3) / cycleDays;
  }

  // March-based Gregorian conversion, following Neri and Schneider.
  function _timestampToDate(
    uint256 timestamp
  ) private pure returns (uint256 year, uint256 month, uint256 day) {
    uint256 daysElapsed = timestamp / 1 days + UNIX_EPOCH_DAY;
    uint256 century = _completedPeriods(daysElapsed, 146097);
    uint256 dayOfCentury = daysElapsed - (century * 146097) / 4;
    uint256 yearOfCentury = _completedPeriods(dayOfCentury, 1461);
    uint256 dayOfYear = dayOfCentury - (yearOfCentury * 1461) / 4;
    year = century * 100 + yearOfCentury;

    // Each five-month group from March through December spans 153 days.
    // January and February are months 13 and 14 until we restore the calendar year.
    month = (5 * dayOfYear + 2) / 153 + 3;
    uint256 firstDayOfMonth = (153 * (month - 3) + 2) / 5;
    day = dayOfYear - firstDayOfMonth + 1;
    if (month > 12) {
      month -= 12;
      ++year;
    }
  }
}
