defmodule LiveVue.E2E.VaporHybridLive do
  @moduledoc false
  use Phoenix.LiveView

  alias Phoenix.LiveView.JS

  defmodule VaporForm do
    @moduledoc false
    use Ecto.Schema

    import Ecto.Changeset

    @derive LiveVue.Encoder
    @primary_key false
    embedded_schema do
      field(:name, :string)
      field(:email, :string)
    end

    def changeset(form, attrs) do
      form
      |> cast(attrs, [:name, :email])
      |> validate_required([:name, :email], message: "is required")
      |> validate_length(:name, min: 2, message: "must be at least 2 characters")
      |> validate_format(:email, ~r/^[^\s]+@[^\s]+$/, message: "must be a valid email")
    end
  end

  def mount(_params, _session, socket) do
    initial_data = %{
      title: "Vapor Island",
      count: 1,
      meta: %{tag: "alpha"},
      extra: %{initial_key: "initial_val"}
    }

    initial_items = [
      %{id: 1, name: "Item 1"},
      %{id: 2, name: "Item 2"},
      %{id: 3, name: "Item 3"}
    ]

    form = %VaporForm{} |> VaporForm.changeset(%{}) |> to_form(as: :vapor_form)

    socket =
      socket
      |> assign(:tab, "overview")
      |> assign(:data, initial_data)
      |> assign(:next_id, 4)
      |> assign(:form, form)
      |> assign(:submitted_names, [])
      |> assign(:uploaded_files, [])
      |> assign(:slot_text, "Initial Default Slot")
      |> assign(:badge_text, "v1")
      |> stream_configure(:items, dom_id: &"vapor-item-#{&1.id}")
      |> stream(:items, initial_items)
      |> allow_upload(:vapor_files,
        accept: ~w(.txt),
        max_entries: 2,
        max_file_size: 100_000,
        auto_upload: false
      )

    {:ok, socket}
  end

  def handle_params(params, _uri, socket) do
    {:noreply, assign(socket, :tab, Map.get(params, "tab", "overview"))}
  end

  # Props & applyPatch (including dynamic key add/delete)
  def handle_event("update_scalar", %{"title" => title, "count" => count}, socket) do
    {:noreply,
     update(socket, :data, fn data ->
       data |> Map.put(:title, title) |> Map.put(:count, count)
     end)}
  end

  # v-on:boost (data-handlers)
  def handle_event("boost_count", %{"delta" => delta}, socket) do
    {:noreply, update(socket, :data, fn data -> Map.put(data, :count, data.count + delta) end)}
  end

  # useEventReply
  def handle_event("echo_reply", %{"text" => text}, socket) do
    {:reply, %{echoed: "reply:" <> text}, socket}
  end

  def handle_event("update_nested", %{"tag" => tag}, socket) do
    {:noreply, update(socket, :data, &put_in(&1, [:meta, :tag], tag))}
  end

  def handle_event("add_dynamic_key", %{"key" => key, "value" => value}, socket) do
    {:noreply,
     update(socket, :data, fn data ->
       put_in(data, [:extra, key], value)
     end)}
  end

  def handle_event("remove_dynamic_key", %{"key" => key}, socket) do
    {:noreply,
     update(socket, :data, fn data ->
       extra =
         data.extra
         |> Map.delete(key)
         |> then(fn m ->
           try do
             Map.delete(m, String.to_existing_atom(key))
           rescue
             ArgumentError -> m
           end
         end)

       Map.put(data, :extra, extra)
     end)}
  end

  # LiveStreams
  def handle_event("stream_append", %{"name" => name}, socket) do
    id = socket.assigns.next_id

    socket =
      socket
      |> stream_insert(:items, %{id: id, name: name})
      |> assign(:next_id, id + 1)

    {:noreply, socket}
  end

  def handle_event("stream_update_first", %{"name" => name}, socket) do
    {:noreply, stream_insert(socket, :items, %{id: 1, name: name})}
  end

  def handle_event("stream_prepend_limit", _params, socket) do
    id = socket.assigns.next_id
    new_items = [%{id: id, name: "Top A"}, %{id: id + 1, name: "Top B"}]

    socket =
      socket
      |> stream(:items, new_items, at: 0, limit: 4)
      |> assign(:next_id, id + 2)

    {:noreply, socket}
  end

  def handle_event("stream_append_limit", _params, socket) do
    id = socket.assigns.next_id
    new_items = [%{id: id, name: "End X"}, %{id: id + 1, name: "End Y"}]

    socket =
      socket
      |> stream(:items, new_items, at: -1, limit: -4)
      |> assign(:next_id, id + 2)

    {:noreply, socket}
  end

  def handle_event("stream_batch_delete", %{"ids" => ids}, socket) do
    socket =
      Enum.reduce(ids, socket, fn id, acc ->
        stream_delete_by_dom_id(acc, :items, "vapor-item-#{id}")
      end)

    {:noreply, socket}
  end

  def handle_event("stream_clear", _params, socket) do
    {:noreply, socket |> stream(:items, [], reset: true) |> assign(:next_id, 1)}
  end

  # useLiveEvent
  def handle_event("trigger_notice", %{"message" => message}, socket) do
    {:noreply, push_event(socket, "vapor_notice", %{message: message})}
  end

  # useLiveForm
  def handle_event("validate_form", %{"vapor_form" => params}, socket) do
    form =
      %VaporForm{}
      |> VaporForm.changeset(params)
      |> Map.put(:action, :validate)
      |> to_form(as: :vapor_form)

    {:noreply, assign(socket, :form, form)}
  end

  def handle_event("submit_form", %{"vapor_form" => params}, socket) do
    changeset = VaporForm.changeset(%VaporForm{}, params)

    if changeset.valid? do
      {:ok, data} = Ecto.Changeset.apply_action(changeset, :insert)
      reset_form = %VaporForm{} |> VaporForm.changeset(%{}) |> to_form(as: :vapor_form)

      {:reply, %{reset: true},
       socket
       |> assign(:form, reset_form)
       |> update(:submitted_names, &(&1 ++ [data.name]))}
    else
      form = to_form(%{changeset | action: :insert}, as: :vapor_form)
      {:noreply, assign(socket, :form, form)}
    end
  end

  # useLiveUpload
  def handle_event("validate_upload", _params, socket) do
    {:noreply, socket}
  end

  def handle_event("cancel-upload", %{"ref" => ref}, socket) do
    {:noreply, cancel_upload(socket, :vapor_files, ref)}
  end

  def handle_event("save_upload", _params, socket) do
    files =
      consume_uploaded_entries(socket, :vapor_files, fn %{path: path}, entry ->
        File.rm(path)
        {:ok, %{name: entry.client_name, size: entry.client_size}}
      end)

    {:noreply, update(socket, :uploaded_files, &(&1 ++ files))}
  end

  # Phoenix data-slots dynamic update
  def handle_event("update_slots", %{"default" => default_text, "badge" => badge_text}, socket) do
    {:noreply, socket |> assign(:slot_text, default_text) |> assign(:badge_text, badge_text)}
  end

  def render(assigns) do
    ~H"""
    <div id="vapor-hybrid-root">
      <div data-pw-server-submitted={Enum.join(@submitted_names, ",")}>
        Submitted: {Enum.join(@submitted_names, ", ")}
      </div>

      <LiveVue.vue
        id="vapor-main-island"
        v-component="vapor-hybrid/vapor_island"
        v-socket={@socket}
        v-ssr={true}
        v-on:boost={JS.push("boost_count")}
        tab={@tab}
        data={@data}
        form={@form}
        upload={@uploads.vapor_files}
        uploadedFiles={@uploaded_files}
      >
        <p data-pw-slot-default-inner>{@slot_text}</p>
        <:badge><span data-pw-slot-badge-inner>{@badge_text}</span></:badge>
      </LiveVue.vue>

      <LiveVue.vue
        id="vapor-stream-island"
        v-component="vapor-hybrid/vapor_stream"
        v-socket={@socket}
        v-ssr={false}
        items={@streams.items}
      />

      <LiveVue.vue
        id="vapor-client-only-island"
        v-component="vapor-hybrid/vapor_client_only"
        v-socket={@socket}
        v-ssr={false}
        label="Client-Only Vapor"
        count={@data.count}
      />
    </div>
    """
  end
end

defmodule LiveVue.E2E.VaporInjectLive do
  @moduledoc false
  use Phoenix.LiveView

  def mount(_params, _session, socket) do
    {:ok, assign(socket, mode: "vdom-vapor", parent_version: 1, page_label: "Initial Page")}
  end

  def handle_params(%{"mode" => mode}, _uri, socket) do
    {:noreply, assign(socket, :mode, mode)}
  end

  def handle_event("bump_parent", _params, socket) do
    {:noreply, update(socket, :parent_version, &(&1 + 1))}
  end

  def handle_event("update_page_label", %{"label" => label}, socket) do
    {:noreply, assign(socket, :page_label, label)}
  end

  def render(assigns) do
    layout_component =
      case assigns.mode do
        "vdom-vapor" -> "vapor-hybrid/vdom_layout"
        _ -> "vapor-hybrid/vapor_layout"
      end

    page_component =
      case assigns.mode do
        "vapor-vdom" -> "vapor-hybrid/vdom_page"
        _ -> "vapor-hybrid/vapor_page"
      end

    sidebar_component =
      case assigns.mode do
        "vapor-vapor" -> "vapor-hybrid/vapor_page"
        _ -> "vapor-hybrid/vdom_page"
      end

    assigns =
      assign(assigns,
        layout_component: layout_component,
        page_component: page_component,
        sidebar_component: sidebar_component
      )

    ~H"""
    <div id="vapor-inject-root">
      <button phx-click="bump_parent" data-pw-bump-parent>Bump Parent</button>
      <button phx-click="update_page_label" phx-value-label="Updated Page" data-pw-update-page-label>
        Update Page Label
      </button>

      <LiveVue.vue
        id="vh-layout"
        v-component={@layout_component}
        v-socket={@socket}
        v-ssr={true}
        mode={@mode}
        parentVersion={@parent_version}
      />

      <LiveVue.vue
        id="vh-page"
        v-component={@page_component}
        v-inject="vh-layout"
        v-socket={@socket}
        v-ssr={true}
        label={@page_label}
        role="main"
      />

      <LiveVue.vue
        id="vh-sidebar"
        v-component={@sidebar_component}
        v-inject:sidebar="vh-layout"
        v-socket={@socket}
        v-ssr={true}
        label="Sidebar Panel"
        role="sidebar"
      />
    </div>
    """
  end
end
