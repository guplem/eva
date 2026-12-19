// Builds the golden cases of Eva's Things engine.
//
// It runs the Dart original (things_core) on inputs built from a fixed seed, and writes each input with its answer
// to test/fixtures/things-golden/. Eva's TypeScript copy must give the same answer for every case.
// Run it from tools/things-golden/: `dart run bin/generate.dart ../../test/fixtures/things-golden`.
import "dart:convert";
import "dart:io";
import "dart:math";

import "package:things_core/things_core.dart";
import "package:timezone/data/latest_all.dart" as tz_data;
import "package:timezone/timezone.dart" as tz;

// The zones: plain ones, and ones whose changes stress the date logic (a 30-minute change, a change at midnight,
// an offset of 12:45).
const List<String> zoneNames = <String>[
  "UTC",
  "Europe/Madrid",
  "America/New_York",
  "Australia/Sydney",
  "Asia/Kolkata",
  "Australia/Lord_Howe",
  "America/Santiago",
  "America/Havana",
  "Pacific/Chatham",
];

final Random random = Random(1409);
late Map<String, tz.Location> locations;

void main(List<String> arguments) {
  if (arguments.length != 1) {
    stderr.writeln("Usage: dart run bin/generate.dart <output folder>");
    exit(2);
  }
  CoreLog.onWarning = (String message, {required bool assertInDevelopment}) {};
  tz_data.initializeTimeZones();
  locations = <String, tz.Location>{for (final String name in zoneNames) name: tz.getLocation(name)};
  final Directory output = Directory(arguments.single)..createSync(recursive: true);

  final Map<String, List<Map<String, Object?>>> files = <String, List<Map<String, Object?>>>{
    "zones": zoneCases(),
    "dates": dateCases(),
    "weekly-schedules": scheduleCases(),
    "thing-state": stateCases(),
    "prioritization": prioritizationCases(),
    "ties": tieCases(),
    "mutations": mutationCases(),
    "stored": storedCases(),
    "sorts": sortCases(),
  };
  for (final MapEntry<String, List<Map<String, Object?>>> file in files.entries) {
    // One case per line: a diff of new cases stays readable, and the files stay small.
    final String text = "[\n${file.value.map(jsonEncode).join(",\n")}\n]\n";
    File("${output.path}/${file.key}.json").writeAsStringSync(text);
    stdout.writeln("${file.key}: ${file.value.length} cases");
  }
}

// ---------------------------------------------------------------- Encoding

/// A date of an answer: its instant in microseconds and its offset in minutes, so a test checks the zone too.
String? encodeDate(DateTime? date) => date == null ? null : "${date.microsecondsSinceEpoch} ${date.timeZoneOffset.inMinutes}";

/// A date of an input, in the stored form (UTC ISO text). The zone of the case places it.
String? storedDate(DateTime? date) =>
    date == null ? null : DateTime.fromMicrosecondsSinceEpoch(date.microsecondsSinceEpoch, isUtc: true).toIso8601String();

String refOf(ThingFS thing) => "${thing.groupId}/${thing.id}";

List<String> refs(Iterable<ThingFS> things) => things.map(refOf).toList();

Map<String, Object?> encodeDependency(Dependency dependency) => dependency.toMap();

Map<String, Object?> encodeUser(UserFS user) => <String, Object?>{
  "activeThing": user.activeThing,
  "activeThingGroup": user.activeThingGroup,
  "sessionStart": storedDate(user.sessionStart),
  "activeThingSetDate": storedDate(user.activeThingSetDate),
  "sessionDuration": user.sessionDuration?.inMicroseconds,
  "avoidedGroups": user.avoidedGroups.toList(),
  "daysUntilAutomaticDeletionOfFinalizedThings": user.daysUntilAutomaticDeletionOfFinalizedThings,
  "daysUntilPermanentDeletionOfDeletedThings": user.daysUntilPermanentDeletionOfDeletedThings,
  "unmetGroupNeeds": user.unmetNeeds.map((String key, Set<String> value) => MapEntry<String, List<String>>(key, value.toList())),
  "groupAvoidanceType": user.groupAvoidanceType.index,
  "minimumImportanceRequired": user.minimumImportanceRequired,
  "startSessionWithShortTask": user.startSessionWithShortTask,
};

Map<String, Object?> encodeGroup(GroupFS group) => <String, Object?>{
  "id": group.id,
  "needs": group.needs.map((NeedDefinition need) => <String, Object?>{"id": need.id, "name": need.name}).toList(),
};

Map<String, Object?> encodeFrequency(FrequencyData frequency) => <String, Object?>{
  "repetitions": frequency.repetitions,
  "repetitionsUnit": frequency.repetitionsUnit.toValue(),
  "wait": frequency.wait,
  "waitUnit": frequency.waitUnit.toValue(),
  "finishDate": storedDate(frequency.finishDate),
};

/// A Thing in the stored form, with its dates in UTC. The zone of the case places them.
// Null and empty fields are left out: the reader gives their defaults, which the cases check too.
Map<String, Object?> encodeThing(ThingFS thing) => <String, Object?>{
  for (final MapEntry<String, dynamic> entry in thing.toMap().entries)
    if (entry.value != null && !(entry.value is List && (entry.value as List<dynamic>).isEmpty) && entry.key != "documentType")
      entry.key: entry.value,
};

/// The Thing that a test gets back from [encodeThing], with its dates in [location], as the CLI reads one.
ThingFS inZone(ThingFS thing, tz.Location location) => thing.withDates((DateTime date) => tz.TZDateTime.from(date, location));

// ---------------------------------------------------------------- Random values

T pick<T>(List<T> values) => values[random.nextInt(values.length)];

bool chance(double probability) => random.nextDouble() < probability;

tz.Location randomLocation() => locations[pick(zoneNames)]!;

/// The transitions of [location] from 2023 to 2028, in milliseconds since the epoch.
List<int> transitionsOf(tz.Location location) {
  final int from = DateTime.utc(2023).millisecondsSinceEpoch;
  final int to = DateTime.utc(2029).millisecondsSinceEpoch;
  return location.transitionAt.where((int at) => at >= from && at < to).toList();
}

/// A moment that stresses the date logic: near a clock change, a month end, a week end, or anywhere.
tz.TZDateTime randomNow(tz.Location location) {
  final double kind = random.nextDouble();
  final List<int> transitions = transitionsOf(location);
  if (kind < 0.3 && transitions.isNotEmpty) {
    final int at = pick(transitions);
    final int shift = random.nextInt(4 * 60 * 60 * 1000) - 2 * 60 * 60 * 1000;
    return tz.TZDateTime.fromMillisecondsSinceEpoch(location, at + shift);
  }
  if (kind < 0.45) {
    final int month = 1 + random.nextInt(12);
    return tz.TZDateTime(location, 2024 + random.nextInt(4), month, 27 + random.nextInt(6), pick(<int>[0, 1, 22, 23]), random.nextInt(60));
  }
  if (kind < 0.6) {
    // 2024-01-07 is a Sunday.
    final tz.TZDateTime sunday = tz.TZDateTime(location, 2024, 1, 7 + 7 * random.nextInt(200));
    return sunday.copyWithSameZone(hour: pick(<int>[0, 23]), minute: random.nextInt(60)) as tz.TZDateTime;
  }
  final int start = DateTime.utc(2024).millisecondsSinceEpoch;
  final int span = DateTime.utc(2028).millisecondsSinceEpoch - start;
  return tz.TZDateTime.fromMillisecondsSinceEpoch(location, start + (random.nextDouble() * span).floor());
}

/// A span of time with a sign, at one of several scales.
Duration randomShift() {
  final int sign = chance(0.75) ? -1 : 1;
  final int micros = switch (random.nextInt(5)) {
    0 => random.nextInt(90) * Duration.microsecondsPerMinute,
    1 => random.nextInt(48) * Duration.microsecondsPerHour + random.nextInt(60) * Duration.microsecondsPerMinute,
    2 => random.nextInt(60) * Duration.microsecondsPerDay + random.nextInt(24) * Duration.microsecondsPerHour,
    3 => random.nextInt(800) * Duration.microsecondsPerDay + random.nextInt(86400) * Duration.microsecondsPerSecond,
    _ => random.nextInt(20) * Duration.microsecondsPerMinute + random.nextInt(60) * Duration.microsecondsPerSecond,
  };
  // Sub-second parts: none mostly, milliseconds sometimes, microseconds rarely.
  final int fraction = chance(0.7) ? 0 : (chance(0.8) ? random.nextInt(1000) * 1000 : random.nextInt(1000000));
  return Duration(microseconds: sign * (micros + fraction));
}

tz.TZDateTime near(tz.TZDateTime now) => now.add(randomShift());

/// A date next to [now] for a boundary check: the same moment, one microsecond off, or 15 minutes off.
tz.TZDateTime boundary(tz.TZDateTime now) =>
    now.add(Duration(microseconds: pick(<int>[0, 1, -1, 15 * 60 * 1000000, -15 * 60 * 1000000, 15 * 60 * 1000000 - 1])));

DayTime randomDayTime() => DayTime(hour: random.nextInt(24), minute: chance(0.6) ? pick(<int>[0, 15, 30, 45]) : random.nextInt(60));

DayTimeFrame randomFrame() {
  final DayTime a = randomDayTime();
  final DayTime b = randomDayTime();
  if (chance(0.8)) return a.isBefore(b) ? DayTimeFrame(start: a, end: b) : DayTimeFrame(start: b, end: a);
  return DayTimeFrame(start: a, end: b);
}

WeekSchedule randomWeekSchedule(String id) => WeekSchedule(
  randomFrame(),
  monday: chance(0.5),
  tuesday: chance(0.5),
  wednesday: chance(0.5),
  thursday: chance(0.5),
  friday: chance(0.5),
  saturday: chance(0.5),
  sunday: chance(0.5),
  id: id,
);

WeeklySchedule? randomWeeklySchedule() {
  final double kind = random.nextDouble();
  if (kind < 0.1) return WeeklySchedule();
  if (kind < 0.15) return WeeklySchedule(<WeekSchedule>[]);
  return WeeklySchedule(<WeekSchedule>[for (int i = 0; i < 1 + random.nextInt(3); i++) randomWeekSchedule("w$i")]);
}

const List<double> importances = <double>[0, 1 / 3, 2 / 3, 1];

TimePeriod randomUnit() => pick(TimePeriod.values);

String? randomText() =>
    pick(<String?>[null, "", "  ", "water the plants", "Call the bank", "ÉCOLE", "a very long name that goes on and on and on past fifty letters"]);

const List<String> groupIds = <String>["g0", "g1", "g2"];

Set<String> randomNeeds([double probability = 0.25]) => <String>{
  for (final String need in <String>["n0", "n1", "n2", "n3"])
    if (chance(probability)) need,
};

/// A library of Things around [now]. Some dependencies point to missing Things or to the same id in another group.
List<ThingFS> randomLibrary(tz.TZDateTime now, {int? size}) {
  final int count = size ?? 1 + random.nextInt(10);
  final List<String> ids = <String>[for (int i = 0; i < count; i++) "t$i"];
  return <ThingFS>[for (final String id in ids) randomThing(id, pick(groupIds), now, ids)];
}

ThingFS randomThing(String id, String groupId, tz.TZDateTime now, List<String> ids) {
  // "total" more often: only such a Thing has a deadline, which the prioritization reads.
  final TimePeriod repetitionsUnit = chance(0.4) ? TimePeriod.total : randomUnit();
  final TimePeriod waitUnit = randomUnit();
  final Duration durationA = Duration(
    minutes: pick(<int>[0, 1, 5, 15, 30, 60, 120, random.nextInt(200)]),
    seconds: chance(0.2) ? random.nextInt(60) : 0,
  );
  final Duration durationB = Duration(minutes: pick(<int>[0, 5, 10, 45, 90, random.nextInt(200)]));
  final bool ordered = chance(0.9);
  return ThingFS(
    id: id,
    creationId: chance(0.2) ? "c-$id" : "",
    groupId: groupId,
    name: randomText(),
    description: chance(0.5) ? randomText() : null,
    completionDates: <DateTime>[
      for (int i = 0; i < pick(<int>[0, 0, 1, 1, 2, 3, 5]); i++) chance(0.15) ? boundary(now) : near(now),
    ],
    deletionDate: chance(0.1) ? near(now) : null,
    startDate: chance(0.25) ? (chance(0.3) ? boundary(now) : near(now)) : null,
    finishDate: chance(0.3) ? (chance(0.3) ? boundary(now) : near(now)) : null,
    weeklySchedule: chance(0.25) ? randomWeeklySchedule() : null,
    importance: chance(0.85) ? pick(importances) : random.nextDouble(),
    needs: randomNeeds(),
    lastRejection: chance(0.25) ? (chance(0.5) ? boundary(now) : now.subtract(Duration(minutes: random.nextInt(40)))) : null,
    durationMin: ordered ? (durationA < durationB ? durationA : durationB) : durationA,
    durationMax: ordered ? (durationA < durationB ? durationB : durationA) : durationB,
    repetitions: pick(<int>[1, 1, 1, 2, 3, 0]),
    repetitionsUnit: repetitionsUnit,
    // Dart's zone data has no clock changes after 2037, so a wait never reaches past it: Bun's data has them.
    wait: waitUnit == TimePeriod.year ? pick(<int>[0, 0, 1, 1, 2, 3]) : pick(<int>[0, 0, 1, 1, 2, 3, 13]),
    waitUnit: waitUnit,
    dependencies: <Dependency>{
      for (int i = 0; i < pick(<int>[0, 0, 0, 1, 1, 2]); i++)
        Dependency(
          thingId: chance(0.1) ? "missing" : pick(ids),
          groupId: chance(0.8) ? groupId : pick(groupIds),
          completionCriteria: pick(FinishedStatus.values),
          dependantThingId: chance(0.7) ? id : null,
        ),
    },
    lastUpdateOfDependants: chance(0.1) ? near(now) : null,
    updateDate: chance(0.5) ? near(now) : null,
  );
}

/// Groups that define some Needs. A group can be missing, so a Thing of it has no known Needs.
List<GroupFS> randomGroups() => <GroupFS>[
  for (final String id in groupIds)
    if (chance(0.85))
      GroupFS(
        id: id,
        needs: <NeedDefinition>{
          for (final String need in <String>["n0", "n1", "n2"])
            if (chance(0.7)) NeedDefinition(id: need, name: pick(<String>["At home", "at  Home", "No rain", "Café", "cafe", "Online"])),
        },
      ),
];

UserFS randomUser(tz.TZDateTime now, List<ThingFS> library) {
  final ThingFS? active = library.isEmpty || chance(0.5) ? null : pick(library);
  return UserFS(
    activeThing: active?.id,
    activeThingGroup: active?.groupId,
    sessionStart: chance(0.6) ? now.subtract(Duration(minutes: random.nextInt(120) - 10)) : null,
    activeThingSetDate: chance(0.3) ? near(now) : null,
    sessionDuration: chance(0.6) ? Duration(minutes: pick(<int>[0, 5, 15, 30, 60, 90, 240])) : null,
    avoidedGroups: <String>{
      for (final String id in groupIds)
        if (chance(0.25)) id,
    },
    daysUntilAutomaticDeletionOfFinalizedThings: pick(<int>[0, 1, 7, 30]),
    daysUntilPermanentDeletionOfDeletedThings: pick(<int>[0, 1, 30]),
    unmetNeeds: <String, Set<String>>{
      for (final String id in groupIds)
        if (chance(0.7)) id: randomNeeds(0.5),
    },
    groupAvoidanceType: pick(GroupAvoidanceType.values),
    minimumImportanceRequired: pick(<double>[0, 0, 1 / 3, 0.5, 2 / 3]),
    startSessionWithShortTask: chance(0.5),
  );
}

// ---------------------------------------------------------------- Cases

/// The offsets of each zone around each change from 2023 to 2028. A test checks its own zone data with them, so a
/// difference of data fails here and not as a puzzle in the date logic.
List<Map<String, Object?>> zoneCases() => <Map<String, Object?>>[
  for (final String name in zoneNames)
    for (final int at in transitionsOf(locations[name]!))
      <String, Object?>{
        "zone": name,
        "at": at,
        "expected": <String, int>{
          "before": tz.TZDateTime.fromMillisecondsSinceEpoch(locations[name]!, at - 1).timeZoneOffset.inMinutes,
          "after": tz.TZDateTime.fromMillisecondsSinceEpoch(locations[name]!, at).timeZoneOffset.inMinutes,
        },
      },
];

List<Map<String, Object?>> dateCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  // Every clock change, with wall times from three hours before to three hours after, in 15-minute steps.
  for (final String name in zoneNames) {
    final tz.Location location = locations[name]!;
    for (final int at in transitionsOf(location)) {
      final tz.TZDateTime before = tz.TZDateTime.fromMillisecondsSinceEpoch(location, at - 3600 * 1000 * 5);
      final tz.TZDateTime after = tz.TZDateTime.fromMillisecondsSinceEpoch(location, at + 3600 * 1000 * 5);
      final tz.TZDateTime change = tz.TZDateTime.fromMillisecondsSinceEpoch(location, at);
      for (int step = -12; step <= 12; step++) {
        final DateTime wall = DateTime.utc(change.year, change.month, change.day, change.hour, change.minute + 15 * step);
        final List<int> fields = <int>[wall.year, wall.month, wall.day, wall.hour, wall.minute, 0, 0, 0];
        for (final tz.TZDateTime from in <tz.TZDateTime>[before, after]) {
          cases.add(<String, Object?>{
            "fn": "atSameZone",
            "zone": name,
            "date": storedDate(from),
            "fields": fields,
            "expected": encodeDate(from.atSameZone(fields[0], fields[1], fields[2], fields[3], fields[4], fields[5], fields[6], fields[7])),
          });
        }
      }
    }
  }
  // Fields out of range carry over.
  for (int i = 0; i < 300; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime date = randomNow(location);
    final List<int> fields = <int>[
      date.year + pick(<int>[0, 0, 1, -1]),
      pick(<int>[date.month, 0, 13, -1, 1, 12]),
      pick(<int>[date.day, 0, -5, 40, 31, 29, 1]),
      pick(<int>[date.hour, 0, 25, -1, 23]),
      pick(<int>[date.minute, 0, 90, -30]),
      pick(<int>[0, 59, 61]),
      pick(<int>[0, 999, 1500]),
      pick(<int>[0, 1, 1000000]),
    ];
    cases.add(<String, Object?>{
      "fn": "atSameZone",
      "zone": location.name,
      "date": storedDate(date),
      "fields": fields,
      "expected": encodeDate(date.atSameZone(fields[0], fields[1], fields[2], fields[3], fields[4], fields[5], fields[6], fields[7])),
    });
  }
  for (int i = 0; i < 400; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime date = chance(0.3) ? tz.TZDateTime(location, pick(<int>[2000, 2024, 2027, 2028]), 2, 28, 12) : randomNow(location);
    final tz.TZDateTime other = chance(0.5) ? boundary(date) : near(date);
    final int? hour = chance(0.5) ? random.nextInt(24) : null;
    final int? minute = chance(0.5) ? random.nextInt(60) : null;
    final int? day = chance(0.3) ? pick(<int>[1, 15, 31, 0]) : null;
    final int? firstWeekday = chance(0.5) ? null : 1 + random.nextInt(7);
    final DayTime dayTime = randomDayTime();
    cases.add(<String, Object?>{
      "fn": "dateHelpers",
      "zone": location.name,
      "date": storedDate(date),
      "other": storedDate(other),
      "copy": <String, Object?>{"day": day, "hour": hour, "minute": minute},
      "firstWeekday": firstWeekday,
      "dayTime": dayTime.toStringFormatted,
      "expected": <String, Object?>{
        "copyWithSameZone": encodeDate(date.copyWithSameZone(day: day, hour: hour, minute: minute, second: 0)),
        "firstMomentOfWeek": encodeDate(date.firstMomentOfWeek(firstWeekday: firstWeekday)),
        "lastMomentOfWeek": encodeDate(date.lastMomentOfWeek(firstWeekday: firstWeekday)),
        "isSameDay": date.isSameDay(other),
        "isSameWeek": date.isSameWeek(other),
        "isSameMonth": date.isSameMonth(other),
        "isSameYear": date.isSameYear(other),
        "isLeapYear": date.isLeapYear,
        "daysInMonth": date.daysInMonth,
        "daysInYear": date.daysInYear,
        "weekday": date.weekday,
        "dayTimeAsDateTime": encodeDate(dayTime.asDateTime(date: date)),
      },
    });
  }
  return cases;
}

List<Map<String, Object?>> scheduleCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 500; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime date = randomNow(location);
    final WeeklySchedule schedule = randomWeeklySchedule() ?? WeeklySchedule();
    final List<WeekSchedule> entries = schedule.list ?? <WeekSchedule>[];
    // A date exactly at a start or an end of the first entry, to check the strict comparisons.
    final tz.TZDateTime probe = entries.isNotEmpty && chance(0.3)
        ? date.copyWithSameZone(
                hour: chance(0.5) ? entries.first.timeFrame.start.hour : entries.first.timeFrame.end.hour,
                minute: chance(0.5) ? entries.first.timeFrame.start.minute : entries.first.timeFrame.end.minute,
                second: 0,
                millisecond: 0,
                microsecond: 0,
              )
              as tz.TZDateTime
        : date;
    cases.add(<String, Object?>{
      "fn": "weeklySchedule",
      "zone": location.name,
      "date": storedDate(probe),
      "schedule": schedule.toMap(),
      "expected": <String, Object?>{
        "isDateIncluded": schedule.isDateIncluded(probe),
        "isNullOrEmpty": schedule.isNullOrEmpty,
        "length": schedule.length,
        "getNextDateIncluded": encodeDate(schedule.getNextDateIncluded(date: probe)),
        "getNextStartDate": encodeDate(schedule.getNextStartDate(date: probe)),
        "getNextEndOfScheduleAfterDate": encodeDate(schedule.getNextEndOfScheduleAfterDate(date: probe)),
        "entries": <Map<String, Object?>>[
          for (final WeekSchedule entry in entries)
            <String, Object?>{
              "isDayIncluded": <bool>[for (int day = 0; day <= 8; day++) entry.isDayIncluded(day)],
              "isDayOfDateIncluded": entry.isDayOfDateIncluded(probe),
              "getNextDateIncluded": encodeDate(entry.getNextDateIncluded(date: probe)),
              "getNextStartDate": encodeDate(entry.getNextStartDate(date: probe)),
              "getNextEndDate": encodeDate(entry.getNextEndDate(date: probe)),
              "isInRange": entry.timeFrame.isInRange(probe),
              "isBeforeStart": entry.timeFrame.isBeforeStart(probe),
              "isAfterStart": entry.timeFrame.isAfterStart(probe),
              "isBeforeEnd": entry.timeFrame.isBeforeEnd(probe),
              "isAfterEnd": entry.timeFrame.isAfterEnd(probe),
              "duration": entry.timeFrame.duration.inMicroseconds,
              "switched": <String>[for (int day = 0; day <= 8; day++) days(entry.getWithSwitchedDay(day))],
            },
        ],
      },
    });
  }
  // The changes of a list: add (also a duplicate id), update (also a missing id), remove.
  for (int i = 0; i < 100; i++) {
    final WeeklySchedule schedule = randomWeeklySchedule() ?? WeeklySchedule();
    final WeeklySchedule start = WeeklyScheduleMapper.fromMap(schedule.toMap());
    final WeekSchedule added = randomWeekSchedule(pick(<String>["w0", "w1", "w9"]));
    final WeekSchedule updated = randomWeekSchedule(pick(<String>["w0", "w2", "w9"]));
    final String removed = pick(<String>["w0", "w1", "w9"]);
    final WeeklySchedule afterAdd = WeeklyScheduleMapper.fromMap(start.toMap())..add(added);
    final WeeklySchedule afterUpdate = WeeklyScheduleMapper.fromMap(start.toMap())..update(updated);
    final WeeklySchedule afterRemove = WeeklyScheduleMapper.fromMap(start.toMap())..remove(removed);
    cases.add(<String, Object?>{
      "fn": "weeklyScheduleChanges",
      "schedule": start.toMap(),
      "added": added.toMap(),
      "updated": updated.toMap(),
      "removed": removed,
      "expected": <String, Object?>{
        "add": afterAdd.toMap(),
        "update": afterUpdate.toMap(),
        "remove": afterRemove.toMap(),
        "copyEquals": start.copy() == start,
      },
    });
  }
  return cases;
}

List<Map<String, Object?>> stateCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 300; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime now = randomNow(location);
    final List<ThingFS> stored = randomLibrary(now);
    final Set<ThingFS> library = stored.map((ThingFS thing) => inZone(thing, location)).toSet();
    final List<GroupFS> groups = randomGroups();
    final UserFS user = randomUser(now, stored);
    final Map<String, Set<String>> validNeeds = Prioritization.validNeedIdsByGroup(groups);
    final Duration available = Duration(seconds: pick(<int>[0, 1, 30, 59, 60, 300, 1800, 3600, 7200, -60, random.nextInt(20000)]));
    final tz.TZDateTime end = now.add(available);
    final List<ThingFS> things = library.toList();
    cases.add(<String, Object?>{
      "fn": "thingState",
      "zone": location.name,
      "now": storedDate(now),
      "end": storedDate(end),
      "things": stored.map(encodeThing).toList(),
      "groups": groups.map(encodeGroup).toList(),
      "user": encodeUser(user),
      "expected": <Map<String, Object?>>[
        for (final ThingFS thing in things)
          <String, Object?>{
            "blockReason": thing.blockReason(date: now, endAvailableTime: end, allThings: library)?.name,
            "blocked": thing.blocked(date: now, endAvailableTime: end, allThings: library),
            "impossibleToDo": thing.impossibleToDo(unmetNeeds: user.unmetNeeds, validNeedIds: validNeeds[thing.groupId]),
            "impossibleToDoWithoutValidNeeds": thing.impossibleToDo(unmetNeeds: user.unmetNeeds),
            "readyToDo": thing.readyToDo(
              date: now,
              endAvailableTime: end,
              allThings: library,
              unmetNeeds: user.unmetNeeds,
              validNeedIds: validNeeds[thing.groupId],
            ),
            "notStarted": thing.notStarted(date: now),
            "ongoing": thing.ongoing(date: now),
            "temporallyFinished": thing.temporallyFinished(date: now),
            "fullyFinished": thing.fullyFinished(date: now),
            "deleted": thing.deleted(date: now),
            "nextExecutionDate": encodeDate(thing.nextExecutionDate(date: now)),
            "nextExecutionDateAfterWaitPeriod": encodeDate(thing.nextExecutionDateAfterWaitPeriod(date: now)),
            "nextExecutionAfterLastCompletion": encodeDate(
              thing.lastCompletionDate == null ? null : thing.nextExecutionDateAfterWaitPeriod(date: thing.lastCompletionDate!),
            ),
            "completedInTimeFrame": thing.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(date: now),
            "hasBeenRejectedRecently": thing.hasBeenRejectedRecently(date: now),
            "hasUnfinishedDependency": thing.hasUnfinishedDependency(date: now, allThings: library),
            "isThereEnoughTime": thing.isThereEnoughTime(remainingAvailableDuration: available),
            "isThereEnoughTimeNull": thing.isThereEnoughTime(remainingAvailableDuration: null),
            "expectedDuration": thing.expectedDuration.inMicroseconds,
            "urgency": thing.urgency(now),
            "importanceComputed": <double>[
              thing.importanceComputed(null),
              for (final GroupAvoidanceType type in GroupAvoidanceType.values) thing.importanceComputed(user.avoidedGroups, avoidanceType: type),
            ],
            "isRecurrent": thing.isRecurrent,
            "isInfinite": thing.isInfinite,
            "nameFormatted": thing.nameFormatted,
            "lastCompletionDate": encodeDate(thing.lastCompletionDate),
            "deadline": encodeDate(thing.deadline),
            "endDate": encodeDate(thing.endDate),
            "invalidReason": thing.invalidReason(allThings: library)?.name,
            "hasCircularDependencies": thing.hasCircularDependencies(allThings: library),
            "dependenciesThings": <List<Object?>>[
              for (final MapEntry<Dependency, ThingFS> entry in thing.dependenciesThings(allThings: library).entries)
                <Object?>[encodeDependency(entry.key), refOf(entry.value)],
            ],
            "dependantsOfThing": thing
                .dependantsOfThing(allThings: library)
                ?.entries
                .map((MapEntry<Dependency, ThingFS> entry) => <Object?>[encodeDependency(entry.key), refOf(entry.value)])
                .toList(),
            "incompatibleDependencies": refs(
              thing.getDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(allThings: library).values,
            ),
            "blockedDependants": refs(thing.getDependantsBlockedBecauseRequireThisThingToBeFullyFinished(allThings: library).values),
            "compareForSorting": <int>[for (final ThingFS other in things) thing.compareForSorting(other, date: now).sign],
            "deletionStage": <String>[
              for (final (int, int) days in <(int, int)>[(0, 0), (7, 30), (1, 1)])
                ThingMutations.deletionStage(
                  thing: thing,
                  daysFromFinalizedUntilSoftDeleted: days.$1,
                  daysFromSoftDeletedToPermanentlyDeleted: days.$2,
                  now: now,
                ).name,
            ],
          },
      ],
    });
  }
  return cases;
}

Map<String, Object?> prioritizationCase(tz.Location location, tz.TZDateTime now, List<ThingFS> stored) {
  Set<ThingFS> fresh() => stored.map((ThingFS thing) => inZone(thing, location)).toSet();
  final Set<ThingFS> library = fresh();
  final List<GroupFS> groups = randomGroups();
  final UserFS user = randomUser(now, stored);
  final Map<String, Set<String>> validNeeds = Prioritization.validNeedIdsByGroup(groups);
  final Duration available = Duration(minutes: pick(<int>[0, 1, 5, 15, 30, 60, 120, 240, 480]), seconds: chance(0.2) ? 30 : 0);
  final Set<ThingFS> avoid = library.where((ThingFS _) => chance(0.15)).toSet();
  final List<int> avoidIndexes = <int>[
    for (int i = 0; i < library.length; i++)
      if (avoid.contains(library.elementAt(i))) i,
  ];
  final Set<ThingFS> scheduleSet = fresh();
  final Set<ThingFS> sortSet = fresh();
  return <String, Object?>{
    "fn": "prioritization",
    "zone": location.name,
    "now": storedDate(now),
    "available": available.inMicroseconds,
    "things": stored.map(encodeThing).toList(),
    "groups": groups.map(encodeGroup).toList(),
    "user": encodeUser(user),
    "avoid": avoidIndexes,
    "expected": <String, Object?>{
      "validNeedIdsByGroup": validNeeds.map((String key, Set<String> value) => MapEntry<String, List<String>>(key, value.toList())),
      for (final bool short in <bool>[false, true])
        "getBest${short ? "Short" : ""}": Prioritization.getBest(
          allThings: library,
          avoidSelecting: avoid,
          date: now,
          availableTime: available,
          avoidedGroups: user.avoidedGroups,
          groupAvoidanceType: user.groupAvoidanceType,
          unmetNeeds: user.unmetNeeds,
          minimumImportance: user.minimumImportanceRequired,
          validNeedIdsByGroup: validNeeds,
          preferShortDuration: short,
        )?.let(refOf),
      "pickActiveThing": Prioritization.pickActiveThing(
        user: user,
        allThings: library,
        groups: groups,
        date: now,
        availableTime: available,
      )?.let(refOf),
      "heldBackByUnmetNeeds": refs(
        Prioritization.heldBackByUnmetNeeds(
          user: user,
          allThings: library,
          groups: groups,
          date: now,
          availableTime: available,
          avoidSelecting: avoid,
        ),
      ),
      for (final bool only in <bool>[false, true])
        "getThingsToDo${only ? "Now" : ""}": refs(
          Prioritization.getThingsToDo(
            allThings: library,
            thingsToFilter: library,
            date: now,
            endAvailableTime: now.add(available),
            unmetNeeds: user.unmetNeeds,
            includeOnlyThoseThatCanBeDoneAtGivenDate: only,
            minimumImportance: user.minimumImportanceRequired,
            avoidedGroups: user.avoidedGroups,
            groupAvoidanceType: user.groupAvoidanceType,
            validNeedIdsByGroup: validNeeds,
          ),
        ),
      "nextAvailabilityDate": encodeDate(Prioritization.nextAvailabilityDate(things: library, after: now)),
      "getSchedule": refs(
        Prioritization.getSchedule(
          thingsToSchedule: scheduleSet,
          start: now,
          endOfAvailableTime: now.add(available),
          avoidedGroups: user.avoidedGroups,
          groupAvoidanceType: user.groupAvoidanceType,
          unmetNeeds: user.unmetNeeds,
          minimumImportance: user.minimumImportanceRequired,
          validNeedIdsByGroup: validNeeds,
        ),
      ),
      // The schedule simulates each completion inside the set that it gets.
      "scheduleSetAfter": <List<Object?>>[
        for (final ThingFS thing in scheduleSet) <Object?>[refOf(thing), thing.completionDates.map(encodeDate).toList()],
      ],
      "getSorted": refs(
        Prioritization.getSorted(
          allThings: sortSet,
          date: now,
          endAvailableTime: now.add(available),
          unmetNeeds: user.unmetNeeds,
          avoidedGroups: user.avoidedGroups,
          groupAvoidanceType: user.groupAvoidanceType,
          minimumImportance: user.minimumImportanceRequired,
          validNeedIdsByGroup: validNeeds,
        ),
      ),
      "sortSetAfter": refs(sortSet),
    },
  };
}

List<Map<String, Object?>> prioritizationCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 300; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime now = randomNow(location);
    cases.add(prioritizationCase(location, now, randomLibrary(now, size: 2 + random.nextInt(11))));
  }
  return cases;
}

/// Libraries of many Things that tie on importance, deadline and duration, so the last sort of `getBest` decides.
/// Dart's sort is not stable above 32 items, so these check that the copy sorts the same way.
List<Map<String, Object?>> tieCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 30; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime now = randomNow(location);
    final int size = 30 + random.nextInt(40);
    final List<ThingFS> library = <ThingFS>[
      for (int t = 0; t < size; t++)
        ThingFS(
          id: "t$t",
          groupId: pick(groupIds),
          name: "Thing $t",
          durationMax: const Duration(minutes: 10),
          lastRejection: chance(0.6) ? now.subtract(Duration(minutes: 16 + random.nextInt(5) * 60)) : null,
          finishDate: chance(0.1) ? now.add(const Duration(days: 3)) : null,
        ),
    ];
    cases.add(prioritizationCase(location, now, library));
  }
  return cases;
}

ThingFS randomEdit(ThingFS thing, tz.TZDateTime now) {
  ThingFS edited = thing;
  for (int i = 0; i < 1 + random.nextInt(3); i++) {
    edited = switch (random.nextInt(12)) {
      0 => edited.copyWith(name: randomText()),
      1 => edited.copyWith(importance: pick(importances)),
      2 => edited.copyWith(
        durationMin: Duration(minutes: random.nextInt(60)),
        durationMax: Duration(minutes: random.nextInt(120)),
      ),
      3 => edited.copyWith(repetitions: 1 + random.nextInt(3)),
      4 => edited.copyWith(waitUnit: randomUnit()),
      5 => edited.copyWith(finishDate: near(now)),
      6 => edited.copyWith(needs: randomNeeds()),
      7 => edited.copyWith(startDate: null),
      8 => edited.copyWith(weeklySchedule: randomWeeklySchedule()),
      9 => edited.copyWith(description: randomText()),
      10 => edited.copyWith(needs: thing.needs.toList().reversed.toSet()),
      _ => edited,
    };
  }
  return edited;
}

FrequencyData randomFrequency(tz.TZDateTime now) => FrequencyData(
  repetitions: pick(<int>[1, 2, 3]),
  repetitionsUnit: randomUnit(),
  wait: pick(<int>[0, 1, 2]),
  waitUnit: randomUnit(),
  finishDate: chance(0.5) ? near(now) : null,
);

List<Map<String, Object?>> mutationCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 250; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime now = randomNow(location);
    final List<ThingFS> stored = randomLibrary(now, size: 1 + random.nextInt(6));
    final Set<ThingFS> library = stored.map((ThingFS thing) => inZone(thing, location)).toSet();
    final ThingFS thing = library.elementAt(random.nextInt(library.length));
    final ThingFS other = library.elementAt(random.nextInt(library.length));
    final tz.TZDateTime completion = chance(0.5) ? now : near(now);
    final tz.TZDateTime removed = thing.completionDates.isNotEmpty && chance(0.7)
        ? thing.completionDates[random.nextInt(thing.completionDates.length)] as tz.TZDateTime
        : near(now);
    final ThingFS edited = chance(0.1) ? thing : randomEdit(thing, now);
    final FrequencyData frequency = randomFrequency(now);
    final WeeklySchedule? weeklySchedule = randomWeeklySchedule();
    final tz.TZDateTime? start = chance(0.5) ? near(now) : null;
    final double importance = chance(0.5) ? pick(importances) : 0.25;
    final Duration durationMin = Duration(minutes: random.nextInt(60));
    final Duration durationMax = Duration(minutes: random.nextInt(180));
    final ThingRef newReference = ThingRef(thingId: pick(<String>["t0", "t1", "moved"]), groupId: pick(groupIds));
    final FinishedStatus criterion = pick(FinishedStatus.values);
    final UserFS user = randomUser(now, stored);
    final String unmetGroup = pick(groupIds);
    final Set<String> unmetIds = randomNeeds();
    final Duration sessionDuration = Duration(minutes: pick(<int>[0, 15, 60]));
    final List<GroupFS> groups = randomGroups();
    final GroupFS source = groups.isEmpty ? GroupFS(id: "g0") : pick(groups);
    final GroupFS target = groups.isEmpty ? GroupFS(id: "g1") : pick(groups);
    final String? createName = randomText();
    final bool? forceDeleted = pick(<bool?>[null, true, false]);
    final bool removeIfEqual = chance(0.5);
    final ThingFS? activeCandidate = chance(0.2)
        ? null
        : (chance(0.4) && user.activeThing != null ? library.firstWhere((ThingFS t) => t.id == user.activeThing, orElse: () => thing) : thing);
    final ThingFS deletedSwitchThing = chance(0.5) ? thing.copyWith(deletionDate: near(now)) : thing.copyWith(deletionDate: null);
    final NeedReconciliation reconciliation = ThingMutations.reconcileNeeds(thingNeeds: thing.needs, sourceGroup: source, targetGroup: target);
    final Set<String> newIds = reconciliation.needsToAdd.map((NeedDefinition need) => need.id).toSet();
    cases.add(<String, Object?>{
      "fn": "mutations",
      "zone": location.name,
      "now": storedDate(now),
      "things": stored.map(encodeThing).toList(),
      "thing": library.toList().indexOf(thing),
      "other": library.toList().indexOf(other),
      "completion": storedDate(completion),
      "removed": storedDate(removed),
      "edited": encodeThing(edited),
      "frequency": encodeFrequency(frequency),
      "weeklySchedule": weeklySchedule?.toMap(),
      "start": storedDate(start),
      "importance": importance,
      "durationMin": durationMin.inMicroseconds,
      "durationMax": durationMax.inMicroseconds,
      "newReference": newReference.toMap(),
      "criterion": criterion.index,
      "user": encodeUser(user),
      "unmetGroup": unmetGroup,
      "unmetIds": unmetIds.toList(),
      "sessionDuration": sessionDuration.inMicroseconds,
      "source": encodeGroup(source),
      "target": encodeGroup(target),
      "createName": createName,
      "forceDeleted": forceDeleted,
      "deletedSwitchThing": encodeThing(deletedSwitchThing),
      "removeIfEqual": removeIfEqual,
      "active": activeCandidate == null ? null : library.toList().indexOf(activeCandidate),
      "expected": <String, Object?>{
        "create": ThingMutations.create(groupId: thing.groupId, name: createName, now: now).toMap(),
        "complete": ThingMutations.complete(thing: thing, completionDate: completion, now: now),
        "removeCompletion": ThingMutations.removeCompletion(thing: thing, completionDate: removed, now: now),
        "reject": ThingMutations.reject(now: now),
        "softDeleteSwitch": ThingMutations.softDeleteSwitch(thing: deletedSwitchThing, forceDeleted: forceDeleted, now: now),
        "edit": ThingMutations.edit(thing: thing, edited: inZone(edited, location), now: now),
        "frequencyChange": ThingMutations.frequencyChange(frequency: frequency, now: now),
        "isRecurrent": frequency.isRecurrent,
        "isInfinite": frequency.isInfinite,
        "fromThing": encodeFrequency(FrequencyData.fromThing(thing)),
        "rejectionFrequencyMeansDone": <bool>[
          ThingMutations.rejectionFrequencyMeansDone(frequency),
          ThingMutations.rejectionFrequencyMeansDone(null),
        ],
        "scheduleChange": ThingMutations.scheduleChange(start: start, weeklySchedule: weeklySchedule, now: now),
        "importance": ThingMutations.importance(importance: importance, now: now),
        "durations": ThingMutations.durations(durationMin: durationMin, durationMax: durationMax, now: now),
        "dependantsWithoutDependencyOn": ThingMutations.dependantsWithoutDependencyOn(
          reference: thing.asRef(),
          allThings: library,
        ).map(encodeThing).toList(),
        "dependantsPointedTo": ThingMutations.dependantsPointedTo(
          oldReference: thing.asRef(),
          newReference: newReference,
          allThings: library,
          now: now,
        ).map(encodeThing).toList(),
        "withDependencyOn": ThingMutations.withDependencyOn(thing: thing, required: other).map(encodeDependency).toList(),
        "withDependencyOnCriterion": ThingMutations.withDependencyOn(
          thing: thing,
          required: other,
          completionCriteria: criterion,
        ).map(encodeDependency).toList(),
        "withDependencyCriterion": ThingMutations.withDependencyCriterion(
          thing: thing,
          reference: other.asRef(),
          completionCriteria: criterion,
        ).map(encodeDependency).toList(),
        "withoutDependencyOn": ThingMutations.withoutDependencyOn(thing: thing, reference: other.asRef()).map(encodeDependency).toList(),
        "dependenciesChange": ThingMutations.dependenciesChange(dependencies: other.dependencies, now: now),
        "needsChange": ThingMutations.needsChange(needs: other.needs, now: now),
        "reconcileNeeds": <String, Object?>{
          // A new Need gets a random id, so the case names it by its name.
          "needIds": reconciliation.needIds
              .map((String id) => newIds.contains(id) ? "new:${reconciliation.needsToAdd.firstWhere((NeedDefinition n) => n.id == id).name}" : id)
              .toList(),
          "needsToAdd": reconciliation.needsToAdd.map((NeedDefinition need) => need.name).toList(),
        },
        "setActiveThing": UserMutations.setActiveThing(
          user: user,
          newThing: activeCandidate,
          removeActiveThingIfEqualsGivenThing: removeIfEqual,
          now: now,
        ),
        "sessionDuration": UserMutations.sessionDuration(sessionDuration: sessionDuration, now: now),
        "avoidedGroups": UserMutations.avoidedGroups(avoidedGroups: user.avoidedGroups),
        "groupAvoidanceType": UserMutations.groupAvoidanceType(groupAvoidanceType: user.groupAvoidanceType),
        "unmetNeeds": UserMutations.unmetNeeds(unmetNeeds: user.unmetNeeds),
        "unmetNeedsForGroup": UserMutations.unmetNeedsForGroup(
          user: user,
          groupId: unmetGroup,
          unmetNeedIds: unmetIds,
        ).map((String key, Set<String> value) => MapEntry<String, List<String>>(key, value.toList())),
        "minimumImportanceRequired": UserMutations.minimumImportanceRequired(minimumImportance: importance),
        "startSessionWithShortTask": UserMutations.startSessionWithShortTask(startSessionWithShortTask: removeIfEqual),
        "rejectionChanges": UserMutations.rejectionChanges(user: user, thing: thing, edited: inZone(edited, location), now: now),
        "remainingSessionTime": user.getRemainingSessionTime(date: now).inMicroseconds,
      },
    });
  }
  return cases;
}

/// Stored documents with legacy fields and missing fields, read as the app reads them.
List<Map<String, Object?>> storedCases() {
  final List<Map<String, Object?>> cases = <Map<String, Object?>>[];
  for (int i = 0; i < 150; i++) {
    final tz.Location location = randomLocation();
    final tz.TZDateTime now = randomNow(location);
    final Map<String, dynamic> full = randomThing("t$i", pick(groupIds), now, <String>["t0", "t1"]).toMap();
    final Map<String, dynamic> stored = <String, dynamic>{
      for (final MapEntry<String, dynamic> entry in full.entries)
        if (entry.key != "id" && entry.key != "groupId" && (chance(0.7) || entry.key == "documentType")) entry.key: entry.value,
    };
    if (chance(0.3)) stored["priority"] = pick(<num>[0, 1, 0.5]);
    if (chance(0.3)) {
      final List<dynamic> dates = (stored["completionDates"] as List<dynamic>?) ?? <dynamic>[];
      stored["completionDate"] = dates.isNotEmpty && chance(0.5) ? dates.first : storedDate(near(now));
    }
    // Some dates with an offset, which the reader must place at the same moment.
    for (final String key in <String>["startDate", "finishDate", "deletionDate", "lastRejection", "updateDate", "completionDate"]) {
      final Object? value = stored[key];
      if (value is String && chance(0.4)) stored[key] = tz.TZDateTime.from(DateTime.parse(value), randomLocation()).toIso8601String();
    }
    final ThingFS thing = thingFromStored(stored, id: "t$i", groupId: "g0");
    cases.add(<String, Object?>{"fn": "thingFromStored", "stored": stored, "id": "t$i", "groupId": "g0", "expected": thing.toMap()});
  }
  return cases;
}

extension<T> on T {
  R let<R>(R Function(T value) transform) => transform(this);
}

/// The seven days of [entry], Monday first, as a text of ones and zeros.
String days(WeekSchedule entry) => <bool>[
  entry.monday,
  entry.tuesday,
  entry.wednesday,
  entry.thursday,
  entry.friday,
  entry.saturday,
  entry.sunday,
].map((bool day) => day ? "1" : "0").join();

/// Lists with many equal keys, sorted by Dart's `List.sort`. Above 32 items it is not stable, so the copy must give
/// equal items the same order. Each answer is the order of the item indexes after the sort.
List<Map<String, Object?>> sortCases() => <Map<String, Object?>>[
  for (int i = 0; i < 200; i++)
    (() {
      final int length = 2 + random.nextInt(400);
      final List<int> keys = <int>[for (int k = 0; k < length; k++) random.nextInt(1 + random.nextInt(6))];
      final List<int> order = <int>[for (int k = 0; k < keys.length; k++) k]..sort((int a, int b) => keys[a].compareTo(keys[b]));
      return <String, Object?>{"fn": "sort", "keys": keys, "expected": order};
    })(),
];
