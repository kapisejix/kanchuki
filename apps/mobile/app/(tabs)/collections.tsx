import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Clock, Edit, Eye, Link2, MessageCircle, Plus, Send, Trash2 } from 'lucide-react-native';
import { memo, useCallback, useState } from 'react';
import { Alert, FlatList, Image, Modal, Share, Text, TextInput, View } from 'react-native';
import { AnimatedPressable } from '../../src/components/AnimatedPressable';
import { GradientButton } from '../../src/components/GradientButton';
import { KeyboardScreen } from '../../src/components/KeyboardScreen';
import { CollectionListSkeleton } from '../../src/components/Skeleton';
import { WhiteButton } from '../../src/components/WhiteButton';
import { type RetailerMe, collectionApi, retailerApi } from '../../src/lib/api';
import { showError } from '../../src/lib/errors';
import { useScreenInsets } from '../../src/lib/safe-area';

type Collection = {
  id: string;
  title: string;
  slug: string;
  url: string;
  status: string;
  view_count: number;
  enquiry_count: number;
  product_count: number;
  expires_at: string | null;
  created_at: string;
};

function daysUntil(dateStr: string | null): string {
  if (!dateStr) return 'No expiry';
  const diff = Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86_400_000);
  if (diff < 0) return 'Expired';
  if (diff === 0) return 'Expires today';
  return `${diff}d left`;
}

/** Edit-form value: whole days until expiry (min 1), or the 30-day default. */
function expiryDaysLeft(dateStr: string | null): string {
  if (!dateStr) return '30';
  return String(Math.max(1, Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86_400_000)));
}

// ── Edit Collection Modal ──────────────────────────────────────────

function EditCollectionModal({
  visible,
  collection,
  onClose,
  onSaved,
}: {
  visible: boolean;
  collection: Collection | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(collection?.title ?? '');
  const [expiryDays, setExpiryDays] = useState('30');
  const [saving, setSaving] = useState(false);

  // Sync form fields when the modal opens (or opens with a different collection).
  // Adjusted during render, not in an effect (React "adjusting state on prop change").
  const openedFor = visible ? collection : null;
  const [syncedFor, setSyncedFor] = useState<typeof openedFor>(null);
  if (openedFor !== syncedFor) {
    setSyncedFor(openedFor);
    if (openedFor) {
      setTitle(openedFor.title);
      setExpiryDays(expiryDaysLeft(openedFor.expires_at));
    }
  }

  const handleSave = async () => {
    if (!collection || !title.trim()) return;
    setSaving(true);
    try {
      await collectionApi.update(collection.id, {
        title: title.trim(),
        ...(expiryDays ? { expires_days: Number.parseInt(expiryDays, 10) } : {}),
      });
      onSaved();
      onClose();
    } catch (err) {
      showError(err, 'Failed to update');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardScreen>
        <View className="flex-1 bg-black/50 items-center justify-center px-6">
          <View className="bg-white rounded-2xl w-full p-6 gap-4 border border-lavender-200 shadow-xl">
            <Text
              style={{ fontFamily: 'Marcellus_400Regular', letterSpacing: 0.32, fontWeight: '800' }}
              className="text-lg text-spaceCadet-900"
            >
              Edit Collection
            </Text>

            <View>
              <Text className="text-xs font-semibold text-heliotrope-600 mb-1.5">Title</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="Collection name"
                placeholderTextColor="#928EB2"
                className="bg-lavender-50 px-4 py-3 rounded-2xl text-sm font-semibold text-spaceCadet-900 border border-lavender-200"
                autoFocus
              />
            </View>

            <View>
              <Text className="text-xs font-semibold text-heliotrope-600 mb-1.5">
                Expires in (days)
              </Text>
              <TextInput
                value={expiryDays}
                onChangeText={setExpiryDays}
                placeholder="30"
                placeholderTextColor="#928EB2"
                keyboardType="numeric"
                className="bg-lavender-50 px-4 py-3 rounded-2xl text-sm font-semibold text-spaceCadet-900 border border-lavender-200"
              />
            </View>

            <View className="flex-row gap-3 mt-2">
              <View className="flex-1">
                <WhiteButton label="Cancel" disabled={saving} onPress={onClose} />
              </View>
              <View className="flex-1">
                <GradientButton
                  variant="web"
                  label="Save"
                  onPress={() => void handleSave()}
                  disabled={saving || !title.trim()}
                  loading={saving}
                />
              </View>
            </View>
          </View>
        </View>
      </KeyboardScreen>
    </Modal>
  );
}

// ── Memoized Collection Card ───────────────────────────────────────

const CollectionCard = memo(function CollectionCard({
  item,
  onPress,
  onShare,
  onWhatsApp,
  onEdit,
  onDelete,
}: {
  item: Collection;
  onPress: () => void;
  onShare: () => void;
  onWhatsApp: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <AnimatedPressable
      onPress={onPress}
      className="bg-white rounded-2xl p-4 border border-lavender-200 shadow-sm"
    >
      {/* Title + status */}
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-3">
          <Text
            style={{ fontFamily: 'Marcellus_400Regular', letterSpacing: 0.32, fontWeight: '800' }}
            className="text-base text-spaceCadet-900"
          >
            {item.title}
          </Text>
          <Text className="text-xs text-heliotrope-500 font-medium mt-0.5">
            {item.product_count} {item.product_count === 1 ? 'product' : 'products'}
          </Text>
        </View>
        <View className="px-2 py-0.5 rounded-md bg-lavender-100">
          <Text
            className={`text-[11px] font-medium ${
              item.status === 'ACTIVE' ? 'text-spaceCadet-900' : 'text-heliotrope-500'
            }`}
          >
            {item.status.charAt(0) + item.status.slice(1).toLowerCase()}
          </Text>
        </View>
      </View>

      {/* Stats row */}
      <View className="flex-row gap-4 mb-3.5 py-2 px-3 bg-lavender-50 rounded-2xl border border-lavender-200/60">
        <View className="flex-row items-center gap-1.5">
          <Eye size={14} color="#6B4773" />
          <Text className="text-xs text-spaceCadet-900">{item.view_count} views</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <MessageCircle size={14} color="#6B4773" />
          <Text className="text-xs text-spaceCadet-900">{item.enquiry_count} enquiries</Text>
        </View>
        <View className="flex-row items-center gap-1.5">
          <Clock size={14} color="#6B4773" />
          <Text className="text-xs font-medium text-heliotrope-500">
            {daysUntil(item.expires_at)}
          </Text>
        </View>
      </View>

      {/* Share on WhatsApp — opens the customer picker (Select all + one-by-one)
          on the collection detail screen via ?share=1. */}
      {item.status === 'ACTIVE' && (
        <AnimatedPressable
          onPress={onWhatsApp}
          className="flex-row items-center justify-center gap-2 bg-fuchsia-600 py-2.5 rounded-2xl border border-fuchsia-600 mb-2"
        >
          <Send size={14} color="white" />
          <Text className="text-white text-xs font-semibold">Share on WhatsApp</Text>
        </AnimatedPressable>
      )}

      {/* Action buttons row */}
      <View className="flex-row gap-2">
        {/* Share Link — generic OS share sheet */}
        {item.status === 'ACTIVE' && (
          <AnimatedPressable
            onPress={onShare}
            className="flex-1 flex-row items-center justify-center gap-2 bg-spaceCadet-900 py-2.5 rounded-2xl border border-spaceCadet-900"
          >
            <Link2 size={14} color="#E0E1F6" />
            <Text className="text-white text-xs font-semibold">Share Link</Text>
          </AnimatedPressable>
        )}

        {/* Edit */}
        <AnimatedPressable
          onPress={onEdit}
          className="flex-row items-center justify-center bg-lavender-100 border border-lavender-200 px-3.5 py-2.5 rounded-2xl"
          accessibilityLabel="Edit collection"
          accessibilityRole="button"
        >
          <Edit size={14} color="#231F48" />
        </AnimatedPressable>

        {/* Delete */}
        <AnimatedPressable
          onPress={onDelete}
          className="flex-row items-center justify-center bg-red-50 border border-red-200 px-3.5 py-2.5 rounded-2xl"
          accessibilityLabel="Delete collection"
          accessibilityRole="button"
        >
          <Trash2 size={14} color="#DC2626" />
        </AnimatedPressable>
      </View>
    </AnimatedPressable>
  );
});

// ── Collections Screen ─────────────────────────────────────────────

export default function CollectionsScreen() {
  const queryClient = useQueryClient();
  const { headerPaddingTop, tabScrollPaddingBottom } = useScreenInsets();
  const { data: retailerData } = useQuery({
    queryKey: ['retailer', 'me'],
    queryFn: () => retailerApi.getMe(),
    staleTime: 60_000,
  });
  const retailerProfile = (retailerData as { data: RetailerMe } | undefined)?.data;
  const [editTarget, setEditTarget] = useState<Collection | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['collections'],
    queryFn: () => collectionApi.list(),
    staleTime: 30_000,
    gcTime: 300_000,
  });

  const collections = (data as { data: Collection[] } | undefined)?.data ?? [];

  const handleShare = useCallback(async (collection: Collection) => {
    await Share.share({
      message: `Check out ${collection.title}: ${collection.url}`,
      url: collection.url,
    });
  }, []);

  const handleEdit = useCallback((collection: Collection) => {
    setEditTarget(collection);
    setShowEditModal(true);
  }, []);

  const handleDelete = useCallback(
    (collection: Collection) => {
      Alert.alert(
        'Delete Collection',
        `Permanently delete "${collection.title}"? This cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              try {
                await collectionApi.delete(collection.id);
                void queryClient.invalidateQueries({ queryKey: ['collections'] });
              } catch (err) {
                showError(err, 'Failed to delete');
              }
            },
          },
        ],
      );
    },
    [queryClient],
  );

  const handleEditSaved = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['collections'] });
  }, [queryClient]);

  const renderItem = useCallback(
    ({ item }: { item: Collection }) => (
      <CollectionCard
        item={item}
        onPress={() => router.push({ pathname: '/collection/[id]', params: { id: item.id } })}
        onShare={() => void handleShare(item)}
        onWhatsApp={() =>
          router.push({ pathname: '/collection/[id]', params: { id: item.id, share: '1' } })
        }
        onEdit={() => handleEdit(item)}
        onDelete={() => handleDelete(item)}
      />
    ),
    [handleShare, handleEdit, handleDelete],
  );

  const keyExtractor = useCallback((item: Collection) => item.id, []);

  const listEmpty = useCallback(
    () => (
      <View className="items-center py-16 px-8">
        <View className="w-16 h-16 bg-lavender-100 rounded-2xl items-center justify-center mb-4 border border-lavender-200 shadow-sm">
          <Link2 size={24} color="#5A3962" />
        </View>
        <Text
          style={{ fontFamily: 'Marcellus_400Regular', letterSpacing: 0.32, fontWeight: '800' }}
          className="text-spaceCadet-900 text-lg text-center"
        >
          No collections yet
        </Text>
        <Text className="text-heliotrope-500 text-xs text-center mt-1 leading-5">
          Create a collection and share it on WhatsApp{'\n'}so customers can browse and enquire.
        </Text>
        <View className="mt-5 w-full max-w-xs">
          <GradientButton
            variant="web"
            label="Create Collection"
            onPress={() => router.push('/collection/new')}
          />
        </View>
      </View>
    ),
    [],
  );

  return (
    <View className="flex-1 bg-[#F8F7FC]">
      {/* Header — store identity, matches Catalog */}
      <View
        className="bg-white px-5 pb-3 border-b border-lavender-200 flex-row items-center gap-3"
        style={{ paddingTop: headerPaddingTop }}
      >
        <View className="w-10 h-10 rounded-2xl overflow-hidden bg-lavender-100 items-center justify-center border border-lavender-200 shadow-sm">
          {retailerProfile?.logo_url ? (
            <Image
              source={{ uri: retailerProfile.logo_url }}
              style={{ width: '100%', height: '100%' }}
              resizeMode="cover"
            />
          ) : (
            <Text className="text-spaceCadet-900 font-extrabold font-marcellus text-sm">
              {(retailerProfile?.shop_name ?? 'K').slice(0, 2).toUpperCase()}
            </Text>
          )}
        </View>
        <View>
          <Text className="text-base text-spaceCadet-900 font-extrabold font-marcellus">
            {retailerProfile?.shop_name ?? 'Store'}
          </Text>
          <Text className="text-xs text-heliotrope-500">
            {retailerProfile?.city ?? 'Collections'} · {collections.length}{' '}
            {collections.length === 1 ? 'collection' : 'collections'}
          </Text>
        </View>
      </View>

      {isLoading && collections.length === 0 ? (
        <CollectionListSkeleton />
      ) : (
        <FlatList
          data={collections}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={{
            padding: 14,
            gap: 12,
            flexGrow: 1,
            paddingBottom: tabScrollPaddingBottom,
          }}
          ListEmptyComponent={listEmpty}
          windowSize={5}
          maxToRenderPerBatch={10}
          removeClippedSubviews={true}
          initialNumToRender={8}
        />
      )}

      {/* FAB */}
      <AnimatedPressable
        onPress={() => router.push('/collection/new')}
        className="absolute bottom-6 right-5 w-14 h-14 bg-fuchsia-600 rounded-full items-center justify-center shadow-lg border border-white/20"
        style={{
          shadowColor: '#231F48',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.18,
          shadowRadius: 10,
          elevation: 6,
        }}
        accessibilityLabel="New collection"
        accessibilityRole="button"
      >
        <Plus size={24} color="white" strokeWidth={2.5} />
      </AnimatedPressable>

      {/* Edit Modal */}
      <EditCollectionModal
        visible={showEditModal}
        collection={editTarget}
        onClose={() => {
          setShowEditModal(false);
          setEditTarget(null);
        }}
        onSaved={handleEditSaved}
      />
    </View>
  );
}
