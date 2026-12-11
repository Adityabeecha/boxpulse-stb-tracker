import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export default function DashboardTab({
  stats,
  syncing,
  onRefresh,
  onQuickIssue,
  onQuickInstall,
  onSelectPersonStock,
}) {
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={syncing} onRefresh={onRefresh} tintColor="#059669" />
      }
    >
      {/* 3-Stat Borderless White Summary Card */}
      <View style={styles.statsCard}>
        <TouchableOpacity
          style={styles.statCol}
          onPress={() => onSelectPersonStock('')}
          activeOpacity={0.7}
        >
          <Text style={[styles.statNum, { color: '#0284c7' }]}>{stats.totalActive}</Text>
          <Text style={styles.statLabel}>Active</Text>
        </TouchableOpacity>

        <View style={styles.vDivider} />

        <View style={styles.statCol}>
          <Text style={[styles.statNum, { color: '#059669' }]}>{stats.totalInstalled}</Text>
          <Text style={styles.statLabel}>Installed</Text>
        </View>

        <View style={styles.vDivider} />

        <View style={styles.statCol}>
          <Text style={[styles.statNum, { color: '#0f172a' }]}>{stats.totalPeople}</Text>
          <Text style={styles.statLabel}>People</Text>
        </View>
      </View>

      {/* Hero Action Cards */}
      <View style={styles.heroGrid}>
        <TouchableOpacity style={styles.heroGreen} onPress={onQuickIssue} activeOpacity={0.85}>
          <View style={styles.heroIconGreen}>
            <Ionicons name="scan" size={20} color="#ffffff" />
          </View>
          <Text style={styles.heroGreenTitle}>Give Boxes</Text>
          <Text style={styles.heroGreenSub}>1 or 10–20 boxes</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.heroWhite} onPress={onQuickInstall} activeOpacity={0.85}>
          <View style={styles.heroIconBlue}>
            <Ionicons name="checkmark" size={22} color="#0284c7" />
          </View>
          <Text style={styles.heroWhiteTitle}>Mark Installed</Text>
          <Text style={styles.heroWhiteSub}>Clear active box</Text>
        </TouchableOpacity>
      </View>

      {/* Boxes Out Now (Khatabook Ledger List) */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>BOXES OUT NOW</Text>
        {stats.byPerson.length > 0 && <Text style={styles.sectionHint}>Tap to view</Text>}
      </View>

      {stats.byPerson.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="cube-outline" size={30} color="#94a3b8" />
          <Text style={styles.emptyTitle}>No active boxes out</Text>
          <Text style={styles.emptySub}>Tap Give Boxes above to scan and assign stock.</Text>
        </View>
      ) : (
        <View style={styles.ledgerCard}>
          {stats.byPerson.map((person, idx) => {
            const initial = (person.name || '?').slice(0, 1).toUpperCase();
            const isRetailer = person.role === 'Retailer';
            return (
              <TouchableOpacity
                key={person.name}
                style={[styles.ledgerRow, idx > 0 && styles.ledgerBorder]}
                onPress={() => onSelectPersonStock(person.name)}
                activeOpacity={0.7}
              >
                <View style={styles.personLeft}>
                  <View style={[styles.avatar, isRetailer ? styles.avRet : styles.avTech]}>
                    <Text style={[styles.avatarText, isRetailer ? styles.avRetTxt : styles.avTechTxt]}>
                      {initial}
                    </Text>
                  </View>
                  <View>
                    <Text style={styles.personName}>{person.name}</Text>
                    <Text style={styles.personRole}>{person.role}</Text>
                  </View>
                </View>

                <View style={styles.countTag}>
                  <Text style={styles.countTagText}>
                    {person.totalBoxes} box{person.totalBoxes > 1 ? 'es' : ''} →
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20, paddingBottom: 36, gap: 16 },
  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 20,
    paddingVertical: 18,
    paddingHorizontal: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  statCol: { flex: 1, alignItems: 'center', gap: 2 },
  statNum: { fontSize: 28, fontWeight: '800' },
  statLabel: { color: '#64748b', fontSize: 12, fontWeight: '600' },
  vDivider: { width: 1, height: 34, backgroundColor: '#e2e8f0' },
  heroGrid: { flexDirection: 'row', gap: 12 },
  heroGreen: {
    flex: 1,
    backgroundColor: '#059669',
    borderRadius: 20,
    padding: 16,
    gap: 6,
    shadowColor: '#059669',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  heroIconGreen: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroGreenTitle: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  heroGreenSub: { color: 'rgba(255, 255, 255, 0.85)', fontSize: 12, fontWeight: '500' },
  heroWhite: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 16,
    gap: 6,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  heroIconBlue: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#f0f9ff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroWhiteTitle: { color: '#0f172a', fontSize: 15, fontWeight: '800' },
  heroWhiteSub: { color: '#64748b', fontSize: 12, fontWeight: '500' },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
    marginTop: 4,
  },
  sectionTitle: { color: '#64748b', fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
  sectionHint: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  emptyCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 30,
    alignItems: 'center',
    gap: 6,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  emptyTitle: { color: '#334155', fontSize: 15, fontWeight: '700' },
  emptySub: { color: '#64748b', fontSize: 13, textAlign: 'center' },
  ledgerCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  ledgerBorder: { borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  personLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avTech: { backgroundColor: '#f0f9ff' },
  avRet: { backgroundColor: '#fffbeb' },
  avatarText: { fontSize: 15, fontWeight: '800' },
  avTechTxt: { color: '#0284c7' },
  avRetTxt: { color: '#d97706' },
  personName: { color: '#0f172a', fontSize: 15, fontWeight: '700' },
  personRole: { color: '#64748b', fontSize: 12, marginTop: 1 },
  countTag: {
    backgroundColor: '#f6f7f9',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  countTagText: { color: '#0f172a', fontSize: 12, fontWeight: '800' },
});
