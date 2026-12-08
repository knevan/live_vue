defmodule LiveVue.SSR.QuickBEAM do
  @moduledoc """
  Implements SSR using an embedded [QuickBEAM](https://hex.pm/packages/quickbeam) JavaScript runtime.

  Unlike `LiveVue.SSR.NodeJS`, this module runs JavaScript inside the BEAM
  process — no external Node.js installation required.

  ## Setup

  1. Add `quickbeam` to your dependencies:

      ```elixir
      {:quickbeam, "~> 0.11.3"}
      ```

  Optional configuration in `config.exs` or as child spec options:

      config :live_vue, LiveVue.SSR.QuickBEAM,
        pool_size: System.schedulers_online(),
        timeout: 5_000,
        memory_limit: 256 * 1024 * 1024

  2. Configure production SSR:

      ```elixir
      # config/prod.exs
      config :live_vue,
        ssr_module: LiveVue.SSR.QuickBEAM
      ```

  3. Add to your supervision tree in `application.ex`:

      ```elixir
      children = [
        LiveVue.SSR.QuickBEAM,
        # ...
      ]
      ```

  The module loads the SSR bundle from the path configured via `:ssr_filepath`
  (default `"./static/server.mjs"`), relative to the application's `priv` directory.
  """

  @behaviour LiveVue.SSR

  if Code.ensure_loaded?(QuickBEAM) do
    @runtime_opt_keys [
      :apis,
      :memory_limit,
      :max_stack_size,
      :max_convert_depth,
      :max_convert_nodes
    ]

    @bridge_entry """
    import * as mod from "./server.mjs";
    if (typeof globalThis.render !== "function") {
      globalThis.render =
        typeof mod.render === "function"
          ? mod.render
          : (typeof mod.default === "function" ? mod.default : mod.default?.render);
    }
    """

    def child_spec(opts) do
      merged = merged_opts(opts)
      pool_size = normalize_pool_size(Keyword.get(merged, :pool_size, 1))

      %{
        id: __MODULE__,
        start: {__MODULE__, :start_link, [opts]},
        type: if(pool_size > 1, do: :supervisor, else: :worker)
      }
    end

    def start_link(opts \\ []) do
      merged = merged_opts(opts)
      pool_size = normalize_pool_size(Keyword.get(merged, :pool_size, 1))
      timeout = Keyword.get(merged, :timeout)
      runtime_opts = build_runtime_opts(merged)
      bridged = prepare_bundle!()

      if pool_size == 1 do
        case start_worker(__MODULE__, runtime_opts, bridged) do
          {:ok, pid} ->
            store_runtime_config(pid, nil, timeout)
            {:ok, pid}

          {:error, reason} ->
            raise "QuickBEAM SSR bundle evaluation failed: #{inspect(reason)}"
        end
      else
        workers =
          for idx <- 0..(pool_size - 1) do
            Module.concat(__MODULE__, :"Worker#{idx}")
          end

        children =
          Enum.map(workers, fn worker_name ->
            %{
              id: worker_name,
              start: {__MODULE__, :start_worker, [worker_name, runtime_opts, bridged]},
              type: :worker
            }
          end)

        case Supervisor.start_link(children, strategy: :one_for_one, name: __MODULE__) do
          {:ok, sup_pid} ->
            pool = {pool_size, :atomics.new(1, signed: false), List.to_tuple(workers)}
            store_runtime_config(sup_pid, pool, timeout)
            {:ok, sup_pid}

          {:error, reason} ->
            {:error, reason}
        end
      end
    end

    @doc false
    def start_worker(name, runtime_opts, bridged) do
      with {:ok, rt} <- QuickBEAM.start(Keyword.put(runtime_opts, :name, name)),
           :ok <- load_bundle(rt, bridged) do
        {:ok, rt}
      else
        {:error, reason} ->
          stop_if_alive(name)
          {:error, reason}
      end
    end

    @impl true
    def render(name, props, slots) do
      {target, call_opts} = resolve_target_and_opts()

      case QuickBEAM.call(target, "render", [name, props, slots], call_opts) do
        {:ok, html} ->
          html

        {:error, reason} ->
          raise "QuickBEAM SSR render failed for #{name}: #{inspect(reason)}"
      end
    end

    defp resolve_target_and_opts do
      owner = Process.whereis(__MODULE__)

      case :persistent_term.get(__MODULE__, nil) do
        %{owner: ^owner, pool: pool, timeout: timeout} ->
          target = pick_target(pool)
          call_opts = if is_integer(timeout) and timeout > 0, do: [timeout: timeout], else: []
          {target, call_opts}

        _ ->
          {__MODULE__, []}
      end
    end

    defp pick_target(nil), do: __MODULE__

    defp pick_target({size, counter, names}) do
      idx = counter |> :atomics.add_get(1, 1) |> rem(size)
      elem(names, idx)
    end

    defp store_runtime_config(owner, pool, timeout) do
      :persistent_term.put(__MODULE__, %{owner: owner, pool: pool, timeout: timeout})
    end

    defp merged_opts(opts) do
      __MODULE__
      |> then(&Application.get_env(:live_vue, &1, []))
      |> Keyword.merge(opts)
    end

    defp build_runtime_opts(opts) do
      opts
      |> Keyword.take(@runtime_opt_keys)
      |> Keyword.put_new(:apis, [:browser, :node])
    end

    defp normalize_pool_size(size) when is_integer(size) and size >= 1, do: size

    defp normalize_pool_size(other) do
      raise ArgumentError, "expected :pool_size to be a positive integer, got: #{inspect(other)}"
    end

    defp prepare_bundle! do
      code = File.read!(ssr_filepath())

      if Code.ensure_loaded?(OXC) do
        case OXC.bundle(
               [{"__live_vue_bridge__.mjs", @bridge_entry}, {"server.mjs", code}],
               entry: "__live_vue_bridge__.mjs",
               format: :esm,
               treeshake: false,
               external: ["node:*"]
             ) do
          {:ok, bundled} -> bundled
          {:error, _} -> fallback_bridge(code)
        end
      else
        fallback_bridge(code)
      end
    end

    defp fallback_bridge(code) do
      code <>
        ~s|\nif (typeof globalThis.render !== "function" && typeof render === "function") { globalThis.render = render; }\n|
    end

    defp load_bundle(rt, bridged) do
      QuickBEAM.load_module(rt, "server", bridged)
    end

    defp stop_if_alive(name) do
      if pid = Process.whereis(name) do
        try do
          QuickBEAM.stop(pid)
        catch
          :exit, _ -> :ok
        end
      end
    end

    defp ssr_filepath do
      filepath = Application.get_env(:live_vue, :ssr_filepath, "./static/server.mjs")

      if Path.type(filepath) == :absolute do
        filepath
      else
        {:ok, app} = :application.get_application()
        Application.app_dir(app, Path.join("priv", filepath))
      end
    end
  else
    @quickbeam_missing "QuickBEAM is required for LiveVue.SSR.QuickBEAM. Add {:quickbeam, \"~> 0.11.3\"} to your dependencies."

    def child_spec(_opts), do: raise(@quickbeam_missing)
    def start_link(_opts \\ []), do: raise(@quickbeam_missing)

    @impl true
    def render(_name, _props, _slots), do: raise(@quickbeam_missing)
  end
end
